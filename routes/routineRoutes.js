const express = require("express");
const { prisma: defaultPrisma } = require("../config/prisma");
const { serializeDoc, serializeList } = require("../utils/prismaHelpers");

function routineRoutes(collections, helpers) {
  let app, actualCollections;
  if (collections && typeof collections.use === "function") {
    app = collections;
    actualCollections = helpers;
  } else {
    actualCollections = collections;
  }

  const router = express.Router();
  const prisma = defaultPrisma;

  /**
   * রুটিন সেভ ও আপডেট করার API
   * Endpoint: POST /api/admin/routine
   */
  router.post("/api/admin/routine", async (req, res) => {
    try {
      const {
        examTitle,
        hijriYear,
        gregorianYear,
        note,
        dates,
        routineData,
        division,
        academyType,
      } = req.body;

      // ১. ভ্যালিডেশন চেক
      if (
        !examTitle ||
        !Array.isArray(dates) ||
        dates.length === 0 ||
        !Array.isArray(routineData) ||
        routineData.length === 0
      ) {
        return res.status(400).json({
          success: false,
          message:
            "প্রয়োজনীয় তথ্য (Exam Title, Dates এবং Routine Data) সঠিকভাবে দেওয়া হয়নি।",
        });
      }

      const cleanExamTitle = String(examTitle).trim();
      const cleanHijri = hijriYear ? String(hijriYear).trim() : "";
      const cleanDivision = division ? String(division).trim() : "all";

      const existingRoutine = await prisma.routine.findFirst({
        where: {
          examTitle: { equals: cleanExamTitle, mode: "insensitive" },
          hijriYear: cleanHijri,
          division: cleanDivision,
        },
      });

      let result;
      if (existingRoutine) {
        result = await prisma.routine.update({
          where: { id: existingRoutine.id },
          data: {
            examTitle: cleanExamTitle,
            hijriYear: cleanHijri,
            gregorianYear: gregorianYear || "",
            note: note || "",
            dates: dates,
            routineData: routineData,
            division: cleanDivision,
            academyType: academyType || "all",
            updatedAt: new Date(),
          },
        });
      } else {
        result = await prisma.routine.create({
          data: {
            examTitle: cleanExamTitle,
            hijriYear: cleanHijri,
            gregorianYear: gregorianYear || "",
            note: note || "",
            dates: dates,
            routineData: routineData,
            division: cleanDivision,
            academyType: academyType || "all",
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        });
      }

      // সফল রেসপন্স
      res.status(200).json({
        success: true,
        message: "রুটিন ডেটাবেসে সফলভাবে সেভ ও আপডেট করা হয়েছে।",
        data: serializeDoc(result),
      });
    } catch (error) {
      console.error("Routine save error:", error);
      res.status(500).json({
        success: false,
        message: "সার্ভারে রুটিন সেভ করতে সমস্যা হয়েছে।",
        error: error.message,
      });
    }
  });

  /**
   * পরীক্ষার রুটিন লোড করার API
   * Endpoint: GET /api/admin/routine
   */
  router.get("/api/admin/routine", async (req, res) => {
    try {
      const { examTitle, hijriYear, division } = req.query;

      if (!examTitle || !examTitle.trim()) {
        return res
          .status(400)
          .json({ success: false, message: "examTitle প্রয়োজন" });
      }

      const cleanTitle = examTitle.trim();
      const where = {
        examTitle: { equals: cleanTitle, mode: "insensitive" },
      };

      if (hijriYear && hijriYear.trim()) {
        where.hijriYear = hijriYear.trim();
      }

      if (division && division.trim() && division.trim() !== "all") {
        where.division = division.trim();
      }

      const existingRoutine = await prisma.routine.findFirst({
        where,
        orderBy: { updatedAt: "desc" },
      });

      if (existingRoutine) {
        return res.status(200).json({ success: true, data: serializeDoc(existingRoutine) });
      } else {
        return res.status(200).json({
          success: false,
          data: null,
          message: "এই পরীক্ষার কোনো রুটিন পাওয়া যায়নি।",
        });
      }
    } catch (error) {
      console.error("GET /api/admin/routine error:", error);
      return res.status(500).json({ success: false, error: error.message });
    }
  });

  if (app) {
    app.use(router);
  }
  return router;
}

module.exports = routineRoutes;
