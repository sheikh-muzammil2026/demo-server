const express = require("express");
const { prisma: defaultPrisma } = require("../config/prisma");
const { serializeDoc, serializeList, sanitizeYear } = require("../utils/prismaHelpers");

function resultRoutes(collectionsOrApp, helpers, database) {
  let app = null;
  let authHelpers = helpers;

  if (
    collectionsOrApp &&
    typeof collectionsOrApp.use === "function"
  ) {
    app = collectionsOrApp;
    authHelpers = database || helpers;
  }

  const router = express.Router();
  const prisma = defaultPrisma;
  const { getAuthUser, isAdminUser } = authHelpers || {};

  const getStudentClass = (s) => {
    if (!s) return "N/A";
    const academy = typeof s.divisionAcademy === "object" ? s.divisionAcademy : {};
    const hifz = typeof s.divisionHifz === "object" ? s.divisionHifz : {};
    const preHifz = typeof s.divisionPreHifz === "object" ? s.divisionPreHifz : {};
    const officeUse = typeof s.officeUse === "object" ? s.officeUse : {};

    if (academy?.active && academy?.class) return academy.class;
    if (hifz?.active && hifz?.class) return hifz.class;
    if (preHifz?.active && preHifz?.class) return preHifz.class;
    return (
      hifz?.class ||
      preHifz?.class ||
      academy?.class ||
      officeUse?.recommendedClass ||
      s.className ||
      s.class ||
      "N/A"
    );
  };

  /**
   * ডুপ্লিকেট সাবজেক্ট মার্কস রিমুভ করার হেল্পার
   */
  const deduplicateSubjectMarks = (marksArray = [], preferredClass = "") => {
    if (!Array.isArray(marksArray) || marksArray.length <= 1) {
      return Array.isArray(marksArray) ? marksArray : [];
    }

    const getScore = (item) => {
      let score = 0;
      if (
        preferredClass &&
        preferredClass !== "N/A" &&
        item.class === preferredClass
      ) {
        score += 100;
      }
      if (
        item.isPublished ||
        item.term1?.isPublished ||
        item.term2?.isPublished ||
        item.annual?.isPublished
      ) {
        score += 50;
      }
      return score;
    };

    const getTimestamp = (item) => {
      const t = new Date(item.updatedAt || item.createdAt || 0).getTime();
      return Number.isFinite(t) ? t : 0;
    };

    const sorted = [...marksArray].sort((a, b) => {
      const scoreDiff = getScore(a) - getScore(b);
      if (scoreDiff !== 0) return scoreDiff;
      return getTimestamp(a) - getTimestamp(b);
    });

    const uniqueSubjects = Array.from(
      new Map(
        sorted.map((item) => [
          String(
            item.subjectCode ||
              item.subjectId ||
              item.subjectName ||
              item.subject ||
              "",
          ).trim(),
          item,
        ]),
      ).values(),
    );

    return uniqueSubjects;
  };

  /**
   * অ্যাডমিন ওয়ান-টাইম রেজাল্ট পাবলিশ ফিল্ড মাইগ্রেশন API
   * Endpoint: POST /api/admin/results/migrate-publish-status
   */
  router.post("/api/admin/results/migrate-publish-status", async (req, res) => {
    try {
      const authUser = getAuthUser ? await getAuthUser(req) : null;
      if (isAdminUser && !isAdminUser(authUser)) {
        return res.status(403).json({
          success: false,
          message:
            "অননুমোদিত অনুরোধ। শুধুমাত্র অ্যাডমিন মাইগ্রেশন প্রক্রিয়া সম্পন্ন করতে পারেন।",
        });
      }

      const result = await prisma.mark.updateMany({
        where: {
          OR: [{ isPublished: false }],
        },
        data: {
          isPublished: false,
          updatedAt: new Date(),
        },
      });

      res.status(200).json({
        success: true,
        message:
          "রেজাল্ট ডকুমেন্টে isPublished সফলভাবে মাইগ্রেট ও সেট করা হয়েছে।",
        matchedCount: result.count,
        modifiedCount: result.count,
      });
    } catch (error) {
      console.error("Migration endpoint error:", error);
      res.status(500).json({
        success: false,
        message: "মাইগ্রেশন প্রক্রিয়া সম্পন্ন করতে সমস্যা হয়েছে।",
        error: error.message,
      });
    }
  });

  /**
   * রেজাল্ট প্রকাশ / অপ্রকাশিত (Publish / Unpublish) করার API (শুধুমাত্র অ্যাডমিন)
   * Endpoint: PATCH /api/results/publish or POST /api/results/publish
   */
  const handlePublishToggle = async (req, res) => {
    try {
      const authUser = getAuthUser ? await getAuthUser(req) : null;
      if (isAdminUser && !isAdminUser(authUser)) {
        return res.status(403).json({
          success: false,
          message:
            "অননুমোদিত অ্যাক্সেস। শুধুমাত্র অ্যাডমিন ফলাফল প্রকাশ বা অপ্রকাশিত করতে পারেন।",
        });
      }

      const { class: studentClass, examType, year, isPublished } = req.body;

      if (isPublished === undefined) {
        return res.status(400).json({
          success: false,
          message: "isPublished মান প্রদান করা আবশ্যক।",
        });
      }

      const targetPublished = Boolean(isPublished);
      const academicYear = sanitizeYear(year, "২০২৬");

      const where = {
        year: { startsWith: academicYear },
      };

      if (
        studentClass &&
        studentClass !== "all" &&
        studentClass !== "সকল" &&
        studentClass !== "সকল শ্রেণি"
      ) {
        where.class = studentClass;
      }

      // Fetch matching marks to update term-specific JSON
      const marksToUpdate = await prisma.mark.findMany({ where });

      for (const m of marksToUpdate) {
        const updateData = {
          isPublished: targetPublished,
          updatedAt: new Date(),
        };

        if (examType) {
          const currentTermObj = typeof m[examType] === "object" && m[examType] !== null ? m[examType] : {};
          updateData[examType] = {
            ...currentTermObj,
            isPublished: targetPublished,
          };
        }

        await prisma.mark.update({
          where: { id: m.id },
          data: updateData,
        });
      }

      res.status(200).json({
        success: true,
        message: targetPublished
          ? "ফলাফল সফলভাবে প্রকাশিত হয়েছে!"
          : "ফলাফল অপ্রকাশিত করা হয়েছে।",
        matchedCount: marksToUpdate.length,
        modifiedCount: marksToUpdate.length,
      });
    } catch (error) {
      console.error("Publish toggle error:", error);
      res.status(500).json({
        success: false,
        message: "ফলাফল প্রকাশ স্ট্যাটাস আপডেট করতে সমস্যা হয়েছে।",
        error: error.message,
      });
    }
  };

  router.patch("/api/results/publish", handlePublishToggle);
  router.post("/api/results/publish", handlePublishToggle);

  /**
   * নির্দিষ্ট শ্রেণি ও পরীক্ষার পাবলিশ স্ট্যাটাস চেক API
   * Endpoint: GET /api/results/status?class=...&examType=...&year=...
   */
  router.get("/api/results/status", async (req, res) => {
    try {
      const { class: studentClass, examType, term, year } = req.query;
      const currentExam = examType || term;
      const academicYear = sanitizeYear(year, "২০২৬");

      const where = {
        year: { startsWith: academicYear },
      };

      if (
        studentClass &&
        studentClass !== "all" &&
        studentClass !== "সকল" &&
        studentClass !== "সকল শ্রেণি"
      ) {
        where.class = studentClass;
      }

      const sampleDoc = await prisma.mark.findFirst({ where });

      let isPublished = false;
      if (sampleDoc) {
        if (
          currentExam &&
          sampleDoc[currentExam] &&
          typeof sampleDoc[currentExam].isPublished === "boolean"
        ) {
          isPublished = sampleDoc[currentExam].isPublished;
        } else {
          isPublished = Boolean(sampleDoc.isPublished);
        }
      }

      res.status(200).json({
        success: true,
        isPublished: isPublished,
      });
    } catch (error) {
      console.error("Status check error:", error);
      res.status(500).json({
        success: false,
        isPublished: false,
        error: error.message,
      });
    }
  });

  /**
   * ২. নির্দিষ্ট শ্রেণি ও বিষয়ের ইনপুট করা মার্কস চেক/লোড করার API
   * Endpoint: GET /api/marks/get
   * Query Params: ?class=...&subject=...&year=...&examType=...
   */
  router.get("/api/marks/get", async (req, res) => {
    try {
      const {
        class: studentClass,
        subject,
        year,
        examType,
        term,
      } = req.query;
      const currentExam = examType || term;

      if (!studentClass || !subject) {
        return res.status(400).json({
          success: false,
          message: "শ্রেণি (Class) এবং বিষয় (Subject) প্রয়োজনীয়।",
        });
      }

      const cleanYear = sanitizeYear(year, "২০২৬");
      const where = {
        class: studentClass,
        subject: subject,
        year: { startsWith: cleanYear },
      };

      const rawMarks = await prisma.mark.findMany({ where });
      const marks = serializeList(rawMarks);

      let isPublished = false;
      if (marks.length > 0) {
        isPublished = marks.some((m) => {
          if (
            currentExam &&
            m[currentExam] &&
            typeof m[currentExam].isPublished === "boolean"
          ) {
            return m[currentExam].isPublished;
          }
          return Boolean(m.isPublished);
        });
      } else {
        const publishedInClass = await prisma.mark.findFirst({
          where: {
            class: studentClass,
            year: { startsWith: cleanYear },
            isPublished: true,
          },
        });
        if (publishedInClass) {
          isPublished = true;
        }
      }

      res.status(200).json({
        success: true,
        isPublished: isPublished,
        data: marks,
      });
    } catch (error) {
      console.error("Get Marks Error:", error);
      res.status(500).json({
        success: false,
        message: "মার্কস লোড করতে সার্ভারে সমস্যা হয়েছে।",
      });
    }
  });

  /**
   * ৩. নির্দিষ্ট ক্লাসের সকল শিক্ষার্থীর রেজাল্ট / মেরিট লিস্ট দেখার API
   * Endpoint: GET /api/results/class
   */
  router.get("/api/results/class", async (req, res) => {
    try {
      const {
        class: className,
        year,
        term,
        examType,
        page,
        limit,
      } = req.query;
      const currentExam = examType || term;

      if (!className) {
        return res.status(400).json({
          success: false,
          message: "শ্রেণি (Class) প্রয়োজনীয়।",
        });
      }

      const targetYear = sanitizeYear(year, "২০২৬");

      const studentWhere = {
        status: { equals: "Approved", mode: "insensitive" },
        activity: { equals: "active", mode: "insensitive" },
        OR: [
          { className: { equals: className, mode: "insensitive" } },
          { previousClass: { equals: className, mode: "insensitive" } },
          { divisionAcademy: { path: ["class"], equals: className } },
          { divisionHifz: { path: ["class"], equals: className } },
          { divisionPreHifz: { path: ["class"], equals: className } },
          { officeUse: { path: ["recommendedClass"], equals: className } },
        ],
      };

      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.max(1, parseInt(limit, 10) || 20);
      const skip = (pageNum - 1) * limitNum;

      const [total, rawStudents, rawMarksList] = await Promise.all([
        prisma.student.count({ where: studentWhere }),
        prisma.student.findMany({
          where: studentWhere,
          skip,
          take: limitNum,
          orderBy: [{ roll: "asc" }, { studentId: "asc" }],
        }),
        prisma.mark.findMany({
          where: {
            class: className,
            year: { startsWith: targetYear },
          },
        }),
      ]);

      const students = serializeList(rawStudents);
      const marksList = serializeList(rawMarksList);
      const totalPages = Math.ceil(total / limitNum) || 1;

      let isPublished = false;
      if (marksList.length > 0) {
        isPublished = marksList.some((m) => {
          if (
            currentExam &&
            m[currentExam] &&
            typeof m[currentExam].isPublished === "boolean"
          ) {
            return m[currentExam].isPublished;
          }
          return Boolean(m.isPublished);
        });
      }

      const authUser = getAuthUser ? await getAuthUser(req) : null;
      const isAdmin = isAdminUser ? isAdminUser(authUser) : false;

      if (!isPublished && !isAdmin) {
        return res.status(403).json({
          success: false,
          isPublished: false,
          message:
            "ফলাফল এখনো প্রকাশ করা হয়নি। শুধুমাত্র অ্যাডমিন শ্রেণিভিত্তিক ফলাফল দেখতে পারবেন।",
          data: [],
          total: total,
          page: pageNum,
          limit: limitNum,
          totalPages: totalPages,
        });
      }

      const marksByStudent = {};
      marksList.forEach((mark) => {
        const sId = String(mark.studentId);
        if (!marksByStudent[sId]) marksByStudent[sId] = [];
        marksByStudent[sId].push(mark);
      });

      const results = students.map((student) => {
        const sId = String(student.studentId);
        const studentMarks = deduplicateSubjectMarks(
          marksByStudent[sId] || [],
          className,
        );

        const allSubjects = studentMarks.map((item) => ({
          subject: item.subject,
          term1: item.term1 || {},
          term2: item.term2 || {},
          annual: item.annual || {},
          isPublished: item.isPublished,
        }));

        return {
          studentId: sId,
          studentName:
            student.studentNameBangla || student.studentNameEnglish || "N/A",
          roll: student.roll || "N/A",
          allSubjects: allSubjects,
          isPublished: studentMarks[0]?.isPublished ?? isPublished,
        };
      });

      results.sort((a, b) => {
        const rollA = parseInt(a.roll) || Infinity;
        const rollB = parseInt(b.roll) || Infinity;
        return rollA - rollB;
      });

      res.status(200).json({
        success: true,
        data: results,
        total: total,
        page: pageNum,
        limit: limitNum,
        totalPages: totalPages,
        isPublished: isPublished,
        totalCount: total,
        count: results.length,
        currentPage: pageNum,
      });
    } catch (error) {
      console.error("Get Class Results Error:", error);
      res.status(500).json({
        success: false,
        message: "শ্রেণিভিত্তিক ফলাফল লোড করতে সার্ভারে সমস্যা হয়েছে।",
      });
    }
  });

  /**
   * ফলাফল তালিকা এবং অনুসন্ধানের সাধারণ API
   * Endpoint: GET /api/results
   */
  router.get("/api/results", async (req, res) => {
    try {
      const {
        class: className,
        year,
        term,
        examType,
        subject,
        studentId,
        search,
        page,
        limit,
      } = req.query;

      const andClauses = [];

      if (className && className !== "all") {
        andClauses.push({ class: className });
      }

      if (year && year !== "all") {
        const cleanYear = sanitizeYear(year);
        andClauses.push({ year: { startsWith: cleanYear } });
      }

      if (subject && subject !== "all") {
        andClauses.push({ subject: subject });
      }

      if (studentId) {
        andClauses.push({ studentId: String(studentId) });
      }

      if (search && search.trim()) {
        const cleanSearch = search.trim();
        andClauses.push({
          OR: [
            { studentId: { contains: cleanSearch, mode: "insensitive" } },
            { subject: { contains: cleanSearch, mode: "insensitive" } },
            { studentName: { contains: cleanSearch, mode: "insensitive" } },
          ],
        });
      }

      const where = andClauses.length > 0 ? { AND: andClauses } : {};

      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.max(1, parseInt(limit, 10) || 20);
      const skip = (pageNum - 1) * limitNum;

      const [total, rawMarks] = await Promise.all([
        prisma.mark.count({ where }),
        prisma.mark.findMany({
          where,
          skip,
          take: limitNum,
          orderBy: [{ class: "asc" }, { studentId: "asc" }, { subject: "asc" }],
        }),
      ]);

      const marks = serializeList(rawMarks);
      const totalPages = Math.ceil(total / limitNum) || 1;

      res.status(200).json({
        success: true,
        data: marks,
        total: total,
        page: pageNum,
        limit: limitNum,
        totalPages: totalPages,
        totalCount: total,
        count: marks.length,
        currentPage: pageNum,
      });
    } catch (error) {
      console.error("Fetch Results API Error:", error);
      res.status(500).json({
        success: false,
        message: "ফলাফলের তথ্য লোড করতে ব্যর্থ হয়েছে।",
      });
    }
  });

  /**
   * ৪. নির্দিষ্ট শিক্ষার্থীর রেজাল্ট / মার্কশিট দেখার API
   * Endpoint: GET /api/results/student/:studentId
   */
  router.get("/api/results/student/:studentId", async (req, res) => {
    try {
      const { studentId } = req.params;
      const { year, term, examType } = req.query;
      const currentExam = examType || term;

      const targetYear = sanitizeYear(year, "২০২৬");

      const student = await prisma.student.findFirst({
        where: {
          OR: [{ id: String(studentId) }, { studentId: String(studentId) }],
        },
      });

      if (!student) {
        return res.status(404).json({
          success: false,
          message: "শিক্ষার্থীর কোনো তথ্য পাওয়া যায়নি।",
        });
      }

      const studentClass = getStudentClass(student);

      const rawMarksList = await prisma.mark.findMany({
        where: {
          studentId: student.studentId,
          year: { startsWith: targetYear },
        },
      });

      const marksList = deduplicateSubjectMarks(rawMarksList, studentClass);

      let isPublished = false;
      if (marksList.length > 0) {
        isPublished = marksList.some((m) => {
          if (
            currentExam &&
            m[currentExam] &&
            typeof m[currentExam].isPublished === "boolean"
          ) {
            return m[currentExam].isPublished;
          }
          return Boolean(m.isPublished);
        });
      }

      const authUser = getAuthUser ? await getAuthUser(req) : null;
      const isAdmin = isAdminUser ? isAdminUser(authUser) : false;

      if (!isPublished && !isAdmin) {
        return res.status(403).json({
          success: false,
          isPublished: false,
          message: "এই শিক্ষাবর্ষের ফলাফল এখনো প্রকাশিত হয়নি।",
        });
      }

      const results = marksList.map((item) => ({
        subject: item.subject,
        term1: item.term1 || {},
        term2: item.term2 || {},
        annual: item.annual || {},
        isPublished: item.isPublished,
      }));

      let meritPosition = "-";
      try {
        if (studentClass && studentClass !== "N/A") {
          const classStudentWhere = {
            status: { equals: "Approved", mode: "insensitive" },
            activity: { equals: "active", mode: "insensitive" },
            OR: [
              { className: { equals: studentClass, mode: "insensitive" } },
              { previousClass: { equals: studentClass, mode: "insensitive" } },
              { divisionAcademy: { path: ["class"], equals: studentClass } },
              { divisionHifz: { path: ["class"], equals: studentClass } },
              { divisionPreHifz: { path: ["class"], equals: studentClass } },
              { officeUse: { path: ["recommendedClass"], equals: studentClass } },
            ],
          };

          const [allClassStudents, allClassMarks] = await Promise.all([
            prisma.student.findMany({ where: classStudentWhere }),
            prisma.mark.findMany({
              where: {
                class: studentClass,
                year: { startsWith: targetYear },
              },
            }),
          ]);

          const marksByStudent = {};
          allClassMarks.forEach((m) => {
            const sid = String(m.studentId);
            if (!marksByStudent[sid]) marksByStudent[sid] = [];
            marksByStudent[sid].push(m);
          });

          const getSubjectPoint = (mark) => {
            const num = typeof mark === "number" ? mark : parseFloat(mark) || 0;
            if (num >= 80) return 5.0;
            if (num >= 70) return 4.0;
            if (num >= 60) return 3.0;
            if (num >= 50) return 2.0;
            if (num >= 40) return 1.0;
            return 0.0;
          };

          const studentCalculations = [];

          allClassStudents.forEach((cs) => {
            const sid = String(cs.studentId);
            const studentSubjectMarks = deduplicateSubjectMarks(
              marksByStudent[sid] || [],
              studentClass,
            );
            if (studentSubjectMarks.length === 0) return;

            let totalMarks = 0;
            let totalPoints = 0;
            let absentSubsCount = 0;
            let hasFailedSub = false;

            studentSubjectMarks.forEach((item) => {
              let termData = {};
              if (
                currentExam === "term1" ||
                currentExam === "১ম সাময়িক পরীক্ষা"
              ) {
                termData = item.term1 || item["১ম সাময়িক পরীক্ষা"] || {};
              } else if (
                currentExam === "term2" ||
                currentExam === "২য় সাময়িক পরীক্ষা"
              ) {
                termData = item.term2 || item["২য় সাময়িক পরীক্ষা"] || {};
              } else if (
                currentExam === "annual" ||
                currentExam === "বার্ষিক পরীক্ষা"
              ) {
                termData = item.annual || item["বার্ষিক পরীক্ষা"] || {};
              } else {
                termData = item[currentExam] || item.term1 || {};
              }

              const isAbsent =
                Boolean(termData?.isAbsent) ||
                termData?.exam === "A" ||
                termData?.exam === "ABS" ||
                termData?.exam === "অনুঃ" ||
                termData?.ct === "A" ||
                termData?.ct === "ABS" ||
                termData?.ct === "অনুঃ";

              const ct = parseFloat(termData?.ct) || 0;
              const exam = parseFloat(termData?.exam) || 0;
              const total = isAbsent ? 0 : ct + exam;

              if (isAbsent) {
                absentSubsCount++;
                hasFailedSub = true;
              } else if (total < 40) {
                hasFailedSub = true;
                totalMarks += total;
              } else {
                totalMarks += total;
                totalPoints += getSubjectPoint(total);
              }
            });

            const totalSubs = studentSubjectMarks.length;
            const isAbsentAll = absentSubsCount === totalSubs;
            const isPartialAbsent =
              absentSubsCount > 0 && absentSubsCount < totalSubs;
            const gpa =
              totalSubs > 0 &&
              !hasFailedSub &&
              !isAbsentAll &&
              !isPartialAbsent
                ? Math.min(5.0, totalPoints / totalSubs)
                : 0.0;

            const isPassed =
              !hasFailedSub && !isAbsentAll && !isPartialAbsent;

            studentCalculations.push({
              studentId: sid,
              roll: cs.roll || "999999",
              totalMarks,
              gpa,
              isPassed,
            });
          });

          const passedStudents = studentCalculations
            .filter((sc) => sc.isPassed)
            .sort((a, b) => {
              const markDiff = b.totalMarks - a.totalMarks;
              if (markDiff !== 0) return markDiff;
              const gpaDiff = b.gpa - a.gpa;
              if (Math.abs(gpaDiff) > 0.001) return gpaDiff;
              const rollA = parseInt(a.roll, 10) || 999999;
              const rollB = parseInt(b.roll, 10) || 999999;
              return rollA - rollB;
            });

          const meritRankMap = new Map();
          passedStudents.forEach((st, idx) => {
            if (idx > 0) {
              const prev = passedStudents[idx - 1];
              if (st.totalMarks === prev.totalMarks) {
                meritRankMap.set(
                  st.studentId,
                  meritRankMap.get(prev.studentId),
                );
              } else {
                meritRankMap.set(st.studentId, idx + 1);
              }
            } else {
              meritRankMap.set(st.studentId, 1);
            }
          });

          const currentSid = String(student.studentId);
          if (meritRankMap.has(currentSid)) {
            meritPosition = meritRankMap.get(currentSid);
          }
        }
      } catch (meritErr) {
        console.error("Error calculating student merit position:", meritErr);
      }

      res.status(200).json({
        success: true,
        isPublished: isPublished,
        year: targetYear,
        meritPosition: meritPosition,
        student: {
          name:
            student.studentNameBangla || student.studentNameEnglish || "N/A",
          studentId: student.studentId,
          class: studentClass,
          roll: student.roll || "N/A",
          fatherNameBangla: student.fatherNameBangla || "",
          currentAddress: typeof student.currentAddress === "object" ? student.currentAddress : {},
          studentImage: student.studentImage || "",
        },
        results: results,
      });
    } catch (error) {
      console.error("Get Student Results Error:", error);
      res.status(500).json({
        success: false,
        message: "শিক্ষার্থীর ফলাফল লোড করতে সার্ভারে সমস্যা হয়েছে।",
      });
    }
  });

  /**
   * ৫. টিচার প্যানেল থেকে শিক্ষার্থীদের মার্ক ইনপুট বা আপডেট করার API
   * Endpoint: POST /api/marks/input
   */
  router.post("/api/marks/input", async (req, res) => {
    try {
      const {
        class: studentClass,
        subject,
        examType,
        year,
        marksData,
      } = req.body;

      if (
        !studentClass ||
        !subject ||
        !examType ||
        !Array.isArray(marksData) ||
        marksData.length === 0
      ) {
        return res.status(400).json({
          success: false,
          message:
            "প্রয়োজনীয় তথ্য (Class, Subject, Exam Type এবং Marks Data) সঠিকভাবে দেওয়া হয়নি।",
        });
      }

      const academicYear = sanitizeYear(year, "২০২৬");

      const authUser = getAuthUser ? await getAuthUser(req) : null;
      const isAdmin = isAdminUser ? isAdminUser(authUser) : false;
      const teacherEmail =
        authUser?.email ||
        req.body.teacher ||
        req.body.teacherEmail ||
        "unknown";

      const existingPublishedDoc = await prisma.mark.findFirst({
        where: {
          class: studentClass,
          year: { startsWith: academicYear },
          isPublished: true,
        },
      });

      if (existingPublishedDoc && !isAdmin) {
        return res.status(403).json({
          success: false,
          message:
            "ফলাফল ইতোমধ্যে প্রকাশিত হয়েছে। শুধুমাত্র অ্যাডমিন এটি সম্পাদনা বা আপডেট করতে পারবেন।",
        });
      }

      const parseMark = (mark) => {
        if (mark === "" || mark === null || mark === undefined) return null;
        if (
          typeof mark === "string" &&
          (mark.trim().toUpperCase() === "A" ||
            mark.trim().toUpperCase() === "ABS")
        ) {
          return mark.trim().toUpperCase();
        }
        const parsed = parseFloat(mark);
        return !isNaN(parsed) ? parsed : null;
      };

      for (const student of marksData) {
        const { studentId, studentName, roll, ctMark, examMark } = student;
        if (!studentId) continue;

        const sId = String(studentId);
        const ctVal = parseMark(ctMark);
        const examVal = parseMark(examMark);

        const existingMark = await prisma.mark.findUnique({
          where: {
            studentId_year_subject: {
              studentId: sId,
              year: academicYear,
              subject: subject,
            },
          },
        });

        const termData = existingMark && typeof existingMark[examType] === "object" && existingMark[examType] !== null
          ? existingMark[examType]
          : {};

        const updatedTermData = {
          ...termData,
          ct: ctVal,
          exam: examVal,
        };

        await prisma.mark.upsert({
          where: {
            studentId_year_subject: {
              studentId: sId,
              year: academicYear,
              subject: subject,
            },
          },
          create: {
            studentId: sId,
            studentName: studentName || "N/A",
            roll: roll ? String(roll) : "N/A",
            class: studentClass,
            subject: subject,
            year: academicYear,
            teacherEmail: teacherEmail,
            updatedBy: teacherEmail,
            [examType]: updatedTermData,
          },
          update: {
            studentName: studentName || undefined,
            roll: roll ? String(roll) : undefined,
            class: studentClass,
            teacherEmail: teacherEmail,
            updatedBy: teacherEmail,
            updatedAt: new Date(),
            [examType]: updatedTermData,
          },
        });
      }

      res.status(200).json({
        success: true,
        message: "মার্কস সফলভাবে সংরক্ষিত ও আপডেট করা হয়েছে!",
      });
    } catch (error) {
      console.error("Marks Input Error:", error);
      res.status(500).json({
        success: false,
        message: "মার্কস সংরক্ষণ করতে সার্ভারে সমস্যা হয়েছে।",
        error: error.message,
      });
    }
  });

  if (app) {
    app.use(router);
  }

  return router;
}

module.exports = resultRoutes;
