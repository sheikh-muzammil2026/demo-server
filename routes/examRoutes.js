const express = require("express");
const { prisma: defaultPrisma } = require("../config/prisma");
const { serializeDoc, serializeList, sanitizeYear } = require("../utils/prismaHelpers");

function examRoutes(collections, helpers, database) {
  const router = express.Router();
  const prisma = defaultPrisma;

  /**
   * সীট প্ল্যান সামারি রিপোর্ট API
   * Endpoint: GET /api/seat-plans/summary
   */
  router.get("/api/seat-plans/summary", async (req, res) => {
    try {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");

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

      const normalizeYearBn = (raw) => {
        const clean = sanitizeYear(String(raw || ""));
        if (!clean) return "";
        const enDigits = bnToEn(clean).match(/\d{4}/)?.[0];
        return enDigits ? enToBn(enDigits) : "";
      };

      const requestedYearParam = (req.query.year || req.query.sessionYear || "").trim();
      const requestedYearBn =
        requestedYearParam && requestedYearParam.toLowerCase() !== "all"
          ? normalizeYearBn(requestedYearParam)
          : "";

      // ১. স্টুডেন্টদের তালিকা খোঁজা (Approved এবং Active স্ট্যাটাসসহ)
      const allActiveStudents = await prisma.student.findMany({
        where: {
          status: { equals: "Approved", mode: "insensitive" },
          activity: { equals: "active", mode: "insensitive" },
        },
        orderBy: [{ roll: "asc" }, { studentId: "asc" }],
      });

      // শিক্ষাবর্ষের তালিকা সংগ্রহ
      const yearSet = new Set();
      allActiveStudents.forEach((s) => {
        const y = normalizeYearBn(s.sessionYear);
        if (y) yearSet.add(y);
      });

      try {
        const routineRecords = await prisma.routine.findMany({
          select: { gregorianYear: true },
          distinct: ["gregorianYear"],
        });
        routineRecords.forEach((ry) => {
          const y = normalizeYearBn(ry.gregorianYear);
          if (y) yearSet.add(y);
        });
      } catch (yrErr) {
        console.warn("Could not fetch routine years for summary:", yrErr.message);
      }

      if (requestedYearBn) {
        yearSet.add(requestedYearBn);
      }

      const years = Array.from(yearSet).sort(
        (a, b) => Number(bnToEn(b)) - Number(bnToEn(a))
      );
      const academicYear = requestedYearBn || years[0] || "২০২৬";
      if (!years.includes(academicYear)) {
        years.unshift(academicYear);
      }

      const students = requestedYearBn
        ? allActiveStudents.filter(
            (s) => normalizeYearBn(s.sessionYear) === requestedYearBn
          )
        : allActiveStudents;

      // ২. seat_plan টেবিল থেকে ডাটা নিয়ে আসা
      const seatPlans = await prisma.seatPlan.findMany();

      // ৩. seatPlans কে ইন-মেমোরি ম্যাপে রূপান্তর করা
      const seatPlanMap = {};
      seatPlans.forEach((sp) => {
        if (sp.studentId) {
          seatPlanMap[sp.studentId] = sp;
        }
      });

      const normalizeClassName = (name) => {
        if (!name) return "N/A";
        return String(name).normalize("NFC").trim();
      };

      // ৪. শিক্ষার্থীদের হল ভিত্তিক গ্রুপ করা ও ডুপ্লিকেশন দূর করা
      const seenStudentIds = new Set();
      const allocatedSeats = [];
      const unassignedStudents = [];

      students.forEach((student) => {
        const sId = student.studentId;
        const sInternalId = student.id;

        if (sId && seenStudentIds.has(sId)) return;
        if (sId) seenStudentIds.add(sId);

        let rawClass = "N/A";
        const preHifz = typeof student.divisionPreHifz === "object" ? student.divisionPreHifz : {};
        const hifz = typeof student.divisionHifz === "object" ? student.divisionHifz : {};
        const academy = typeof student.divisionAcademy === "object" ? student.divisionAcademy : {};
        const officeUse = typeof student.officeUse === "object" ? student.officeUse : {};

        if (preHifz?.active) {
          rawClass = preHifz.class || "N/A";
        } else if (hifz?.active) {
          rawClass = hifz.class || "N/A";
        } else if (academy?.active) {
          rawClass = academy.class || "N/A";
        } else {
          rawClass = officeUse?.recommendedClass || student.className || "N/A";
        }

        const className = normalizeClassName(rawClass);

        const matchedPlan = seatPlanMap[sId] || seatPlanMap[sInternalId];
        const studentSeatPlan = typeof student.seatPlan === "object" ? student.seatPlan : {};
        let rawHallNo =
          matchedPlan?.room ||
          matchedPlan?.building ||
          matchedPlan?.hallNo ||
          studentSeatPlan?.hallNo;
        let rawSeatNo =
          matchedPlan?.seatNo || studentSeatPlan?.seatNo;

        const hallNo = extractDigits(rawHallNo);
        const seatNo = extractDigits(rawSeatNo);

        if (hallNo && seatNo && hallNo !== "" && seatNo !== "") {
          allocatedSeats.push({
            studentId: sId,
            studentInternalId: sInternalId,
            student: {
              ...student,
              class: className,
            },
            hallNo,
            seatNo,
          });
        } else {
          unassignedStudents.push({
            studentId: sId,
            studentInternalId: sInternalId,
            student: {
              ...student,
              class: className,
            },
          });
        }
      });

      // ৫. allocatedSeats থেকে সরাসরি Summary গণনা করা
      const groupedData = allocatedSeats.reduce((acc, seat) => {
        const hall = seat.hallNo;
        const className = seat.student.class;

        if (!acc[hall]) {
          acc[hall] = {};
        }
        acc[hall][className] = (acc[hall][className] || 0) + 1;
        return acc;
      }, {});

      res.status(200).json({
        success: true,
        data: groupedData,
        academicYear,
        years,
      });
    } catch (error) {
      console.error("Seat Plan Summary Error:", error);
      res.status(500).json({
        success: false,
        message: "সার্ভারে সিট প্ল্যান সামারি প্রস্তুত করতে সমস্যা হয়েছে।",
        error: error.message,
      });
    }
  });

  /**
   * নির্দিষ্ট হলের বিস্তারিত সিট প্ল্যান পাওয়ার API
   * Endpoint: GET /api/seat-plan
   */
  router.get("/api/seat-plan", async (req, res) => {
    try {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");

      const {
        hallNo,
        academicYear: rawAcademicYear,
        examName: rawExamName,
        semester,
        year,
        sessionYear,
      } = req.query;

      if (!hallNo) {
        return res.status(400).json({
          success: false,
          message: "Hall number is required",
        });
      }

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
      const bnHallNo = enToBn(cleanHallNo);

      const requestedYearParam = String(
        rawAcademicYear || year || sessionYear || ""
      ).trim();
      const cleanYear = extractDigits(requestedYearParam);
      const bnYear = enToBn(cleanYear);
      const requestedExam = String(rawExamName || semester || "").trim();

      // স্টুডেন্টদের তালিকা খোঁজা (Approved এবং Active)
      const allStudents = await prisma.student.findMany({
        where: {
          status: { equals: "Approved", mode: "insensitive" },
          activity: { equals: "active", mode: "insensitive" },
        },
        orderBy: [{ roll: "asc" }, { studentId: "asc" }],
      });

      // সংশ্লিষ্ট হলের সিট ফিল্টার
      const matchedStudents = allStudents.filter((student) => {
        const studentSeatPlan = typeof student.seatPlan === "object" ? student.seatPlan : {};
        const sHall = extractDigits(studentSeatPlan?.hallNo);
        if (sHall !== cleanHallNo) return false;

        if (cleanYear) {
          const sYear = extractDigits(student.sessionYear || studentSeatPlan?.academicYear);
          if (sYear && sYear !== cleanYear) return false;
        }

        if (requestedExam) {
          const sExam = String(studentSeatPlan?.examName || "").trim();
          if (sExam && sExam.toLowerCase() !== requestedExam.toLowerCase()) return false;
        }

        return true;
      });

      const formattedStudents = matchedStudents.map((s) => {
        const sp = typeof s.seatPlan === "object" ? s.seatPlan : {};
        let rawClass = "N/A";
        const preHifz = typeof s.divisionPreHifz === "object" ? s.divisionPreHifz : {};
        const hifz = typeof s.divisionHifz === "object" ? s.divisionHifz : {};
        const academy = typeof s.divisionAcademy === "object" ? s.divisionAcademy : {};

        if (preHifz?.active) rawClass = preHifz.class || "N/A";
        else if (hifz?.active) rawClass = hifz.class || "N/A";
        else if (academy?.active) rawClass = academy.class || "N/A";
        else rawClass = s.className || "N/A";

        return {
          _id: s.id,
          id: s.id,
          studentId: s.studentId,
          studentName: s.studentNameBangla || s.studentNameEnglish || "N/A",
          studentNameBangla: s.studentNameBangla,
          studentNameEnglish: s.studentNameEnglish,
          roll: s.roll || "N/A",
          class: rawClass,
          hallNo: cleanHallNo,
          benchNo: sp?.benchNo || "",
          seatNo: sp?.seatNo || "",
          academicYear: sp?.academicYear || s.sessionYear || "২০২৬",
          examName: sp?.examName || requestedExam,
        };
      });

      res.status(200).json({
        success: true,
        data: formattedStudents,
        count: formattedStudents.length,
      });
    } catch (error) {
      console.error("GET /api/seat-plan error:", error);
      res.status(500).json({
        success: false,
        message: "সার্ভারে সিট প্ল্যান লোড করতে সমস্যা হয়েছে।",
        error: error.message,
      });
    }
  });

  /**
   * সিট প্ল্যান সেভ বা আপডেট করার হ্যান্ডলার (POST/PUT)
   */
  const handleSeatPlanSaveOrUpdate = async (req, res) => {
    try {
      const {
        studentId,
        id,
        hallNo,
        benchNo,
        seatNo,
        academicYear,
        year,
        sessionYear,
        examName,
        semester,
      } = req.body;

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

      const targetId = studentId || id;
      if (!targetId) {
        return res.status(400).json({
          success: false,
          message: "studentId অথবা id প্রয়োজন।",
        });
      }

      const cleanHallNo = extractDigits(hallNo);
      const cleanBenchNo = extractDigits(benchNo);
      const cleanSeatNo = extractDigits(seatNo);

      const currentStudent = await prisma.student.findFirst({
        where: {
          OR: [{ id: String(targetId) }, { studentId: String(targetId) }],
        },
      });

      if (!currentStudent) {
        return res.status(404).json({
          success: false,
          message: "শিক্ষার্থী পাওয়া যায়নি।",
        });
      }

      const rawYear = academicYear || year || sessionYear || currentStudent.sessionYear || "";
      const cleanYear = extractDigits(rawYear);
      const cleanExamName = String(examName || semester || "").trim();

      const existingSeatPlanObj = typeof currentStudent.seatPlan === "object" && currentStudent.seatPlan !== null
        ? currentStudent.seatPlan
        : {};

      const updatedSeatPlan = {
        ...existingSeatPlanObj,
        hallNo: cleanHallNo,
        benchNo: cleanBenchNo,
        seatNo: cleanSeatNo,
        academicYear: rawYear || cleanYear || "২০২৬",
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
          academicYear: rawYear || cleanYear || "২০২৬",
          examName: cleanExamName,
        },
      });
    } catch (error) {
      console.error("Save/Update Seat Plan Error:", error);
      res.status(500).json({
        success: false,
        message: "সার্ভারে সিট প্ল্যান আপডেট করতে সমস্যা হয়েছে।",
      });
    }
  };

  router.post("/api/seat-plan", handleSeatPlanSaveOrUpdate);
  router.put("/api/seat-plan", handleSeatPlanSaveOrUpdate);

  /**
   * পরীক্ষার তালিকা পাওয়ার API
   * Endpoint: GET /api/exams/list
   */
  router.get("/api/exams/list", async (req, res) => {
    try {
      const routineRecords = await prisma.routine.findMany({
        select: { examTitle: true },
        distinct: ["examTitle"],
      });
      const titles = routineRecords.map((r) => r.examTitle).filter(Boolean);
      res.status(200).json({ success: true, data: titles });
    } catch (error) {
      console.error("Fetch exams error:", error);
      res.status(500).json({
        success: false,
        message: "পরীক্ষার তালিকা লোড করতে সমস্যা হয়েছে।",
        error: error.message,
      });
    }
  });

  /**
   * পরীক্ষা কক্ষের উপস্থিতি স্বাক্ষরপত্র তৈরির API
   * Endpoint: GET /api/exams/attendance-sheet
   */
  router.get("/api/exams/attendance-sheet", async (req, res) => {
    try {
      const { className, examName } = req.query;

      if (!className || !examName) {
        return res.status(400).json({
          success: false,
          message: "className এবং examName উভয়ই প্রয়োজন।",
        });
      }

      const cleanClass = String(className).trim();

      const students = await prisma.student.findMany({
        where: {
          status: { equals: "Approved", mode: "insensitive" },
          activity: { equals: "active", mode: "insensitive" },
          OR: [
            { className: { equals: cleanClass, mode: "insensitive" } },
            { previousClass: { equals: cleanClass, mode: "insensitive" } },
            { divisionAcademy: { path: ["class"], equals: cleanClass } },
            { divisionHifz: { path: ["class"], equals: cleanClass } },
            { divisionPreHifz: { path: ["class"], equals: cleanClass } },
            { officeUse: { path: ["recommendedClass"], equals: cleanClass } },
          ],
        },
        orderBy: [{ roll: "asc" }, { studentId: "asc" }],
      });

      const routine = await prisma.routine.findFirst({
        where: { examTitle: { equals: String(examName).trim(), mode: "insensitive" } },
      });

      let subjectsList = [];
      let hijriYear = "";
      let englishYear = "";

      if (routine) {
        hijriYear = routine.hijriYear || "";
        englishYear = routine.gregorianYear || "";

        if (Array.isArray(routine.dates) && Array.isArray(routine.routineData)) {
          const classRoutine = routine.routineData.find(
            (r) =>
              r.class === cleanClass ||
              r.class?.toLowerCase() === cleanClass.toLowerCase(),
          );

          if (classRoutine && classRoutine.subjects) {
            subjectsList = routine.dates
              .map((d) => {
                const subjectName = classRoutine.subjects[d.id];
                return {
                  id: d.id,
                  name: subjectName || "",
                  date: d.gregorian + " ইং:",
                  gregorianRaw: d.gregorianRaw || "",
                };
              })
              .filter(
                (sub) =>
                  sub.name && sub.name.trim() !== "" && sub.name !== "—",
              );
          }
        }
      }

      const formattedStudents = students.map((student) => {
        const officeUse = typeof student.officeUse === "object" ? student.officeUse : {};
        return {
          roll: officeUse?.rollNumber || student.roll || "N/A",
          studentId: student.studentId || "N/A",
          studentName:
            student.studentNameBangla ||
            student.studentNameEnglish ||
            "নাম বিহীন",
        };
      });

      res.status(200).json({
        success: true,
        metaData: {
          className: cleanClass,
          examName,
          englishYear: sanitizeYear(englishYear, "২০২৬"),
          hijriYear: sanitizeYear(hijriYear, "১৪৪৭"),
        },
        subjects: subjectsList,
        students: formattedStudents,
      });
    } catch (error) {
      console.error("Attendance Sheet API Error:", error);
      res.status(500).json({
        success: false,
        message:
          "উপস্থিতি স্বাক্ষরপত্র শিটের তথ্য প্রস্তুত করতে সমস্যা হয়েছে।",
        error: error.message,
      });
    }
  });

  return router;
}

module.exports = examRoutes;
