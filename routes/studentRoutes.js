const express = require("express");
const { prisma: defaultPrisma } = require("../config/prisma");
const { serializeDoc, serializeList, sanitizeYear } = require("../utils/prismaHelpers");

function studentRoutes(collections, helpers) {
  const router = express.Router();
  const prisma = collections?.student ? collections : defaultPrisma;

  /**
   * নির্দিষ্ট ক্লাস এবং স্ট্যাটাস অনুযায়ী শিক্ষার্থীদের তালিকা নিয়ে আসার API
   * Endpoint: GET /api/students?class=প্লে&status=approved
   */
  router.get("/api/students", async (req, res) => {
    try {
      const {
        class: className,
        status,
        search,
        sessionYear,
        division,
        academyType,
        type,
        feeCategory,
        activity,
        page,
        limit,
      } = req.query;

      const andClauses = [];

      // অ্যাক্টিভিটি ফিল্টার (গ্লোবাল ডিফল্ট: শুধুমাত্র active শিক্ষার্থী)
      if (activity && activity !== "all") {
        if (activity === "inactive") {
          andClauses.push({
            activity: { in: ["permanent_inactive", "temporary_inactive"] },
          });
        } else {
          andClauses.push({
            activity: { equals: activity.trim(), mode: "insensitive" },
          });
        }
      } else if (!activity) {
        andClauses.push({ activity: "active" });
      }

      if (status && status !== "all") {
        andClauses.push({
          status: { equals: status.trim(), mode: "insensitive" },
        });
      }

      if (sessionYear && sessionYear !== "all") {
        const cleanSessionYear = sanitizeYear(sessionYear);
        andClauses.push({
          sessionYear: { startsWith: cleanSessionYear },
        });
      }

      if (division && division !== "all") {
        if (division === "preHifz") {
          andClauses.push({ divisionPreHifz: { path: ["active"], equals: true } });
        } else if (division === "hifz") {
          andClauses.push({ divisionHifz: { path: ["active"], equals: true } });
        } else if (division === "academy") {
          andClauses.push({ divisionAcademy: { path: ["active"], equals: true } });
        }
      }

      if (academyType && academyType !== "all") {
        andClauses.push({
          divisionAcademy: { path: ["academyType"], equals: academyType },
        });
      }

      if (className && className !== "all") {
        andClauses.push({
          OR: [
            { className: { equals: className, mode: "insensitive" } },
            { previousClass: { equals: className, mode: "insensitive" } },
            { divisionAcademy: { path: ["class"], equals: className } },
            { divisionHifz: { path: ["class"], equals: className } },
            { divisionPreHifz: { path: ["class"], equals: className } },
            { officeUse: { path: ["recommendedClass"], equals: className } },
          ],
        });
      }

      if (type && type !== "all") {
        andClauses.push({
          OR: [
            { divisionPreHifz: { path: ["type"], equals: type } },
            { divisionHifz: { path: ["type"], equals: type } },
            { divisionAcademy: { path: ["type"], equals: type } },
          ],
        });
      }

      if (feeCategory && feeCategory !== "all") {
        andClauses.push({
          officeUse: { path: ["feeCategory"], equals: feeCategory },
        });
      }

      if (search && search.trim()) {
        const cleanSearch = search.trim();
        andClauses.push({
          OR: [
            { studentNameBangla: { contains: cleanSearch, mode: "insensitive" } },
            { studentNameEnglish: { contains: cleanSearch, mode: "insensitive" } },
            { studentId: { contains: cleanSearch, mode: "insensitive" } },
          ],
        });
      }

      const where = andClauses.length > 0 ? { AND: andClauses } : {};

      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.max(1, parseInt(limit, 10) || 20);
      const skip = (pageNum - 1) * limitNum;

      const [total, rawStudents] = await Promise.all([
        prisma.student.count({ where }),
        prisma.student.findMany({
          where,
          skip,
          take: limitNum,
          orderBy: [{ roll: "asc" }, { studentId: "asc" }],
        }),
      ]);

      const students = serializeList(rawStudents);

      res.json({
        success: true,
        count: students.length,
        total,
        totalPages: Math.ceil(total / limitNum) || 1,
        currentPage: pageNum,
        data: students,
      });
    } catch (error) {
      console.error("GET Students Error:", error);
      res.status(500).json({
        success: false,
        message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন।",
      });
    }
  });

  /**
   * সিট প্ল্যান আপডেট করার API
   * Endpoint: PATCH /api/students/:id/seat-plan
   */
  router.patch("/api/students/:id/seat-plan", async (req, res) => {
    try {
      const { id } = req.params;
      const { hallNo, benchNo, seatNo, academicYear, examName, year, semester, sessionYear } = req.body;

      const bnToEn = (str) => {
        if (!str && str !== 0) return "";
        const bnDigits = { "০": "0", "১": "1", "২": "2", "৩": "3", "৪": "4", "৫": "5", "৬": "6", "৭": "7", "৮": "8", "৯": "9" };
        return String(str).replace(/[০-৯]/g, (d) => bnDigits[d] || d);
      };

      const enToBn = (str) => {
        if (!str && str !== 0) return "";
        const enDigits = { "0": "০", "1": "১", "2": "২", "3": "৩", "4": "৪", "5": "৫", "6": "৬", "7": "৭", "8": "৮", "9": "৯" };
        return String(str).replace(/[0-9]/g, (d) => enDigits[d] || d);
      };

      const extractDigits = (val) => {
        if (!val && val !== 0) return "";
        const enStr = bnToEn(val);
        const match = enStr.match(/\d+/);
        return match ? match[0] : String(val).trim();
      };

      const cleanHallNo = extractDigits(hallNo);
      const cleanBenchNo = extractDigits(benchNo);
      const cleanSeatNo = extractDigits(seatNo);

      const currentStudent = await prisma.student.findFirst({
        where: {
          OR: [{ id: String(id) }, { studentId: String(id) }],
        },
      });

      if (!currentStudent) {
        return res.status(404).json({
          success: false,
          message: "শিক্ষার্থী পাওয়া যায়নি।",
        });
      }

      const rawAcademicYear = academicYear || year || sessionYear || currentStudent.sessionYear || "";
      const cleanYear = extractDigits(rawAcademicYear);
      const cleanExamName = String(examName || semester || "").trim();

      const existingSeatPlanObj = typeof currentStudent.seatPlan === "object" && currentStudent.seatPlan !== null
        ? currentStudent.seatPlan
        : {};

      const updatedSeatPlan = {
        ...existingSeatPlanObj,
        hallNo: cleanHallNo,
        benchNo: cleanBenchNo,
        seatNo: cleanSeatNo,
        academicYear: rawAcademicYear || cleanYear || "২০২৬",
        examName: cleanExamName,
      };

      await prisma.student.update({
        where: { id: currentStudent.id },
        data: {
          seatPlan: updatedSeatPlan,
          updatedAt: new Date(),
        },
      });

      if (cleanExamName && currentStudent.studentId) {
        await prisma.seatPlan.upsert({
          where: {
            id: `${currentStudent.studentId}_${cleanExamName}`,
          },
          create: {
            id: `${currentStudent.studentId}_${cleanExamName}`,
            studentId: currentStudent.studentId,
            examName: cleanExamName,
            roll: currentStudent.roll || "",
            hallNo: cleanHallNo,
            seatNo: cleanSeatNo,
            bench: cleanBenchNo,
          },
          update: {
            hallNo: cleanHallNo,
            seatNo: cleanSeatNo,
            bench: cleanBenchNo,
            updatedAt: new Date(),
          },
        }).catch(() => {});
      }

      res.status(200).json({
        success: true,
        message: "সিট প্ল্যান সফলভাবে আপডেট করা হয়েছে।",
        data: {
          hallNo: cleanHallNo,
          benchNo: cleanBenchNo,
          seatNo: cleanSeatNo,
          academicYear: rawAcademicYear || cleanYear || "২০২৬",
          examName: cleanExamName,
        },
      });
    } catch (error) {
      console.error("Update Seat Plan Error:", error);
      res.status(500).json({
        success: false,
        message: "সার্ভারে সিট প্ল্যান আপডেট করতে সমস্যা হয়েছে।",
      });
    }
  });

  /**
   * বাল্ক সিট প্ল্যান আপডেট করার API (Bulk update)
   * Endpoint: POST /api/students/bulk-seat-plan
   */
  router.post("/api/students/bulk-seat-plan", async (req, res) => {
    try {
      const { updates, academicYear, examName } = req.body;
      if (!Array.isArray(updates) || updates.length === 0) {
        return res.status(400).json({ success: false, message: "No updates provided" });
      }

      for (const item of updates) {
        const studentIdentifier = item.studentId || item.id || item._id;
        if (!studentIdentifier) continue;

        const currentStudent = await prisma.student.findFirst({
          where: {
            OR: [{ id: String(studentIdentifier) }, { studentId: String(studentIdentifier) }],
          },
        });

        if (!currentStudent) continue;

        const existingSeatPlan = typeof currentStudent.seatPlan === "object" && currentStudent.seatPlan !== null
          ? currentStudent.seatPlan
          : {};

        const updatedSeatPlan = {
          ...existingSeatPlan,
          hallNo: String(item.hallNo || item.room || ""),
          benchNo: String(item.benchNo || item.bench || ""),
          seatNo: String(item.seatNo || ""),
          academicYear: academicYear || "২০২৬",
          examName: examName || "",
        };

        await prisma.student.update({
          where: { id: currentStudent.id },
          data: {
            seatPlan: updatedSeatPlan,
            updatedAt: new Date(),
          },
        });
      }

      res.status(200).json({
        success: true,
        message: `${updates.length} জন শিক্ষার্থীর সিট প্ল্যান সফলভাবে আপডেট করা হয়েছে।`,
      });
    } catch (error) {
      console.error("Bulk Seat Plan Error:", error);
      res.status(500).json({
        success: false,
        message: "বাল্ক সিট প্ল্যান আপডেট করতে সমস্যা হয়েছে।",
      });
    }
  });

  /**
   * ১. স্টুডেন্টের নির্দিষ্ট তথ্য লোড করার জন্য (GET API)
   * Endpoint: GET /api/students/edit/:id
   */
  router.get("/api/students/edit/:id", async (req, res) => {
    try {
      const id = String(req.params.id);
      const student = await prisma.student.findFirst({
        where: {
          OR: [{ id }, { studentId: id }],
        },
      });

      if (student) {
        res.json({ success: true, data: serializeDoc(student) });
      } else {
        res.status(404).json({
          success: false,
          message: "শিক্ষার্থীর কোনো তথ্য পাওয়া যায়নি।",
        });
      }
    } catch (error) {
      console.error("GET Student Error:", error);
      res.status(500).json({
        success: false,
        message: "সার্ভারে সমস্যা হয়েছে।",
      });
    }
  });

  /**
   * ২. স্টুডেন্টের আপডেটকৃত তথ্য সেভ করার জন্য (PUT API)
   * Endpoint: PUT /api/students/edit/:id
   */
  router.put("/api/students/edit/:id", async (req, res) => {
    try {
      const id = String(req.params.id);
      const updatedData = { ...req.body };

      if (updatedData.sessionYear) {
        updatedData.sessionYear = sanitizeYear(
          updatedData.sessionYear,
          "২০২৬",
        );
      }

      delete updatedData.id;
      delete updatedData._id;

      const existing = await prisma.student.findFirst({
        where: {
          OR: [{ id }, { studentId: id }],
        },
      });

      if (!existing) {
        return res.status(404).json({
          success: false,
          message: "আপডেট করার জন্য শিক্ষার্থীর তথ্য পাওয়া যায়নি।",
        });
      }

      const updatedStudent = await prisma.student.update({
        where: { id: existing.id },
        data: {
          ...updatedData,
          updatedAt: new Date(),
        },
      });

      // Sync back to admission table if studentId exists
      if (updatedStudent.studentId && updatedStudent.studentId !== "Pending") {
        const admissionPayload = { ...updatedStudent };
        delete admissionPayload.id;

        await prisma.admission.updateMany({
          where: { studentId: updatedStudent.studentId },
          data: admissionPayload,
        }).catch(() => {});
      }

      res.json({
        success: true,
        message: "শিক্ষার্থীর তথ্য সফলভাবে আপডেট করা হয়েছে।",
        modifiedCount: 1,
      });
    } catch (error) {
      console.error("PUT Student Error:", error);
      res.status(500).json({
        success: false,
        message: "তথ্য আপডেট করার সময় সার্ভারে সমস্যা হয়েছে।",
      });
    }
  });

  /**
   * ৩. শিক্ষার্থীর অ্যাক্টিভিটি স্ট্যাটাস (active, permanent_inactive, temporary_inactive) আপডেট করার API
   * Endpoint: PATCH /api/students/:id/activity
   */
  router.patch("/api/students/:id/activity", async (req, res) => {
    try {
      const id = String(req.params.id);
      const { activity } = req.body;

      const allowedActivities = [
        "active",
        "permanent_inactive",
        "temporary_inactive",
      ];

      if (!activity || !allowedActivities.includes(activity)) {
        return res.status(400).json({
          success: false,
          message: `অকার্যকর অ্যাক্টিভিটি স্ট্যাটাস। গ্রহণযোগ্য মান: ${allowedActivities.join(", ")}`,
        });
      }

      const student = await prisma.student.findFirst({
        where: {
          OR: [{ id }, { studentId: id }],
        },
      });

      if (!student) {
        return res.status(404).json({
          success: false,
          message: "শিক্ষার্থী পাওয়া যায়নি।",
        });
      }

      await prisma.student.update({
        where: { id: student.id },
        data: {
          activity,
          updatedAt: new Date(),
        },
      });

      // Sync to admissions table if studentId exists
      if (student.studentId) {
        await prisma.admission.updateMany({
          where: { studentId: student.studentId },
          data: { activity, updatedAt: new Date() },
        }).catch(() => {});
      }

      res.status(200).json({
        success: true,
        message: `শিক্ষার্থীর স্ট্যাটাস সফলভাবে '${activity}' করা হয়েছে।`,
        activity,
        studentId: student.studentId,
      });
    } catch (error) {
      console.error("Student Activity Update Error:", error);
      res.status(500).json({
        success: false,
        message: "সার্ভারে স্ট্যাটাস পরিবর্তন করতে সমস্যা হয়েছে।",
        error: error.message,
      });
    }
  });

  return router;
}

module.exports = studentRoutes;
