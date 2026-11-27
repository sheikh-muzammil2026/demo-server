const express = require("express");
const { prisma: defaultPrisma } = require("../config/prisma");
const { serializeDoc, serializeList, sanitizeYear } = require("../utils/prismaHelpers");

function attendanceRoutes(collections, helpers) {
  const router = express.Router();
  const prisma = defaultPrisma;

  /**
   * ১. শ্রেণিভিত্তিক দৈনিক হাজিরা সেভ অথবা আপডেট করা (POST/PUT)
   * Endpoint: POST /api/students-attendance
   */
  router.post("/api/students-attendance", async (req, res) => {
    try {
      const {
        date,
        className,
        sessionYear,
        division,
        records = [],
        recordedBy,
      } = req.body;

      if (!date || !className) {
        return res.status(400).json({
          success: false,
          message: "তারিখ এবং শ্রেণি নির্বাচন করা আবশ্যক।",
        });
      }

      const cleanSessionYear = sanitizeYear(sessionYear, "২০২৬");

      let presentCount = 0;
      let absentCount = 0;
      let lateCount = 0;

      const sanitizedRecords = records.map((r) => {
        const status = (r.status || "present").toLowerCase();
        if (status === "present") presentCount++;
        else if (status === "absent") absentCount++;
        else if (status === "late") lateCount++;

        return {
          studentId: r.studentId || "",
          studentName: r.studentName || "",
          roll: r.roll || "",
          status: status,
          remarks: r.remarks || "",
          updatedAt: new Date().toISOString(),
        };
      });

      const totalStudents = sanitizedRecords.length;
      const attendanceRate = totalStudents > 0
        ? Math.round(((presentCount + lateCount) / totalStudents) * 100)
        : 0;

      await prisma.studentAttendance.upsert({
        where: {
          date_className_sessionYear: {
            date,
            className,
            sessionYear: cleanSessionYear,
          },
        },
        create: {
          date,
          className,
          sessionYear: cleanSessionYear,
          division: division || "সাধারণ",
          records: sanitizedRecords,
          totalStudents,
          presentCount,
          absentCount,
          lateCount,
          attendanceRate,
          recordedBy: recordedBy || "admin",
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        update: {
          division: division || "সাধারণ",
          records: sanitizedRecords,
          totalStudents,
          presentCount,
          absentCount,
          lateCount,
          attendanceRate,
          recordedBy: recordedBy || "admin",
          updatedAt: new Date(),
        },
      });

      res.status(200).json({
        success: true,
        message: "হাজিরা সফলভাবে সংরক্ষিত ও আপডেট হয়েছে!",
        data: {
          date,
          className,
          presentCount,
          absentCount,
          lateCount,
          totalStudents,
        },
      });
    } catch (error) {
      console.error("Save Student Attendance Error:", error);
      res.status(500).json({
        success: false,
        message: "হাজিরা সংরক্ষণ করতে ব্যর্থ হয়েছে।",
        error: error.message,
      });
    }
  });

  /**
   * ২. নির্দিষ্ট তারিখ ও শ্রেণির হাজিরা রেকর্ড লোড করা (GET)
   * Endpoint: GET /api/students-attendance
   */
  router.get("/api/students-attendance", async (req, res) => {
    try {
      const { date, class: className, sessionYear } = req.query;

      if (!date || !className) {
        return res.status(400).json({
          success: false,
          message: "তারিখ ও শ্রেণি প্যারামিটার প্রয়োজন।",
        });
      }

      const cleanSessionYear = sanitizeYear(sessionYear, "২০২৬");

      const attendance = await prisma.studentAttendance.findFirst({
        where: {
          date: String(date),
          className: String(className),
          sessionYear: { startsWith: cleanSessionYear },
        },
      });

      res.status(200).json({
        success: true,
        data: attendance ? serializeDoc(attendance) : null,
      });
    } catch (error) {
      console.error("Fetch Student Attendance Error:", error);
      res.status(500).json({
        success: false,
        message: "হাজিরা তথ্য লোড করতে ব্যর্থ হয়েছে।",
        error: error.message,
      });
    }
  });

  /**
   * ৩. শ্রেণিভিত্তিক সামগ্রিক উপস্থিতি রিপোর্ট ও পরিসংখ্যান (GET Report)
   * Endpoint: GET /api/students-attendance/report
   */
  router.get("/api/students-attendance/report", async (req, res) => {
    try {
      const { class: className, sessionYear, startDate, endDate } = req.query;

      const where = {};
      const andClauses = [];

      if (className && className !== "all") {
        andClauses.push({ className: String(className) });
      }

      if (sessionYear && sessionYear !== "all") {
        const cleanSessionYear = sanitizeYear(sessionYear);
        andClauses.push({ sessionYear: { startsWith: cleanSessionYear } });
      }

      if (startDate && endDate) {
        andClauses.push({ date: { gte: String(startDate), lte: String(endDate) } });
      } else if (startDate) {
        andClauses.push({ date: { gte: String(startDate) } });
      }

      if (andClauses.length > 0) {
        where.AND = andClauses;
      }

      const rawHistory = await prisma.studentAttendance.findMany({
        where,
        orderBy: { date: "desc" },
        take: 100,
      });

      const history = serializeList(rawHistory);

      let totalSessions = history.length;
      let sumPresent = 0;
      let sumAbsent = 0;
      let sumLate = 0;
      let sumTotalEnrolled = 0;

      history.forEach((h) => {
        sumPresent += h.presentCount || 0;
        sumAbsent += h.absentCount || 0;
        sumLate += h.lateCount || 0;
        sumTotalEnrolled += h.totalStudents || 0;
      });

      const overallRate =
        sumTotalEnrolled > 0
          ? Math.round(((sumPresent + sumLate) / sumTotalEnrolled) * 100)
          : 0;

      res.status(200).json({
        success: true,
        metrics: {
          totalSessions,
          sumPresent,
          sumAbsent,
          sumLate,
          sumTotalEnrolled,
          overallRate,
        },
        history,
      });
    } catch (error) {
      console.error("Attendance Report API Error:", error);
      res.status(500).json({
        success: false,
        message: "হাজিরা রিপোর্ট লোড করতে ব্যর্থ হয়েছে।",
        error: error.message,
      });
    }
  });

  return router;
}

module.exports = attendanceRoutes;
