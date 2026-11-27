const express = require("express");
const { prisma: defaultPrisma } = require("../config/prisma");
const { serializeDoc, serializeList, sanitizeYear } = require("../utils/prismaHelpers");

function admitCardRoutes(collections, helpers) {
  const router = express.Router();
  const prisma = defaultPrisma;

  /**
   * পরীক্ষার নামের তালিকা পাওয়ার API
   * Endpoint: GET /api/admit-cards/exams
   */
  router.get("/api/admit-cards/exams", async (req, res) => {
    try {
      const routineList = await prisma.routine.findMany({
        select: { examTitle: true },
        distinct: ["examTitle"],
      });
      const titles = routineList.map((r) => r.examTitle).filter(Boolean);
      res.status(200).json({
        success: true,
        data: titles,
      });
    } catch (error) {
      console.error("Fetch Exam Titles Error:", error);
      res.status(500).json({
        success: false,
        message: "পরীক্ষার তালিকা লোড করা যায়নি।",
      });
    }
  });

  /**
   * একাধিক শিক্ষার্থীর এডমিট কার্ড তৈরির API
   * Endpoint: GET /api/admit-cards
   */
  router.get("/api/admit-cards", async (req, res) => {
    try {
      const { studentIds, examName } = req.query;

      if (!examName) {
        return res.status(400).json({
          success: false,
          message: "examName প্রয়োজন।",
        });
      }

      let ids = [];
      if (studentIds) {
        ids = studentIds
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean);
      }

      if (ids.length === 0) {
        return res.status(200).json({
          success: true,
          data: [],
        });
      }

      // ১. স্টুডেন্টদের তথ্য খোঁজা
      const students = await prisma.student.findMany({
        where: {
          OR: [{ id: { in: ids } }, { studentId: { in: ids } }],
          activity: "active",
        },
        orderBy: [{ roll: "asc" }, { studentId: "asc" }],
      });

      // ২. রুটিন খোঁজা
      const routines = await prisma.routine.findMany({
        where: {
          examTitle: { equals: examName, mode: "insensitive" },
        },
      });

      // ৩. সিট প্ল্যান খোঁজা
      const studentIdCodes = students.map((s) => s.studentId).filter(Boolean);
      const studentIdsList = students.map((s) => s.id);
      const seatPlans = await prisma.seatPlan.findMany({
        where: {
          OR: [
            { studentId: { in: studentIdCodes } },
            { studentId: { in: studentIdsList } },
          ],
        },
      });

      // ৪. এডমিট কার্ড সেটিংস খোঁজা
      let settingRecord = await prisma.setting.findUnique({
        where: { type: "admit_card_settings" },
      });

      let admitCardSettings;
      if (!settingRecord || !settingRecord.data) {
        admitCardSettings = {
          type: "admit_card_settings",
          examCenter: "আস সালাম আইডিয়াল মাদরাসাহ, হবিগঞ্জ",
          instructions: [
            "পরীক্ষা শুরু হওয়ার ২০ মিনিট পূর্বে পরীক্ষা কক্ষে প্রবেশ করে নিজ আসনে বসতে হবে",
            "এডমিট কার্ড, আইডি কার্ড সাথে নিয়ে আসতে হবে",
            "মাদরাসার ড্রেস পরে আসতে হবে",
            "কলম/পেন্সিল, রাবারসহ প্রয়োজনীয় জিনিস সাথে আনতে হবে",
          ],
          signatures: {
            principal: "/principle's_signature.jpg",
            controller: "/principle's_signature.jpg",
          },
        };
        await prisma.setting.upsert({
          where: { type: "admit_card_settings" },
          create: {
            type: "admit_card_settings",
            data: admitCardSettings,
          },
          update: {},
        }).catch(() => {});
      } else {
        admitCardSettings = settingRecord.data;
      }

      // ৫. প্রত্যেক স্টুডেন্টের জন্য এডমিট কার্ডের ডাটা সাজানো
      const admitCards = students.map((student) => {
        let divisionKey = "none";
        let divisionName = "অন্যান্য";
        let className = "N/A";
        let academyType = "";

        const preHifz = typeof student.divisionPreHifz === "object" ? student.divisionPreHifz : {};
        const hifz = typeof student.divisionHifz === "object" ? student.divisionHifz : {};
        const academy = typeof student.divisionAcademy === "object" ? student.divisionAcademy : {};
        const officeUse = typeof student.officeUse === "object" ? student.officeUse : {};

        if (preHifz?.active) {
          divisionKey = "preHifz";
          divisionName = "প্রি-হিফজ";
          className = preHifz.class || "N/A";
        } else if (hifz?.active) {
          divisionKey = "hifz";
          divisionName = "হিফজ";
          className = hifz.class || "N/A";
        } else if (academy?.active) {
          divisionKey = "academy";
          divisionName = "একাডেমিক";
          className = academy.class || "N/A";
          academyType = academy.academyType || "";
        } else {
          className = officeUse?.recommendedClass || student.className || "N/A";
        }

        const routine =
          routines.find(
            (r) => r.division === divisionKey || r.division === "all",
          ) || routines[0];

        let routineList = [];
        if (
          routine &&
          Array.isArray(routine.dates) &&
          Array.isArray(routine.routineData)
        ) {
          const classRoutine = routine.routineData.find(
            (r) =>
              r.class === className ||
              r.class?.toLowerCase() === className?.toLowerCase(),
          );

          if (classRoutine && classRoutine.subjects) {
            routineList = routine.dates
              .map((d) => {
                const subject = classRoutine.subjects[d.id];
                return {
                  date: d.gregorian,
                  day: d.day,
                  subject: subject || "",
                };
              })
              .filter(
                (row) =>
                  row.subject &&
                  row.subject.trim() !== "" &&
                  row.subject !== "—",
              );
          }
        }

        const seatPlan = seatPlans.find(
          (sp) =>
            sp.studentId === student.studentId ||
            sp.studentId === student.id,
        );

        const currentAddr = typeof student.currentAddress === "object" ? student.currentAddress : {};
        const permAddr = typeof student.permanentAddress === "object" ? student.permanentAddress : {};
        const studentSeatPlan = typeof student.seatPlan === "object" ? student.seatPlan : {};

        return {
          _id: student.id,
          id: student.id,
          studentId: student.studentId,
          roll: student.roll || seatPlan?.roll || "N/A",
          studentNameBangla:
            student.studentNameBangla || student.studentNameEnglish || "N/A",
          studentNameEnglish: student.studentNameEnglish || "N/A",
          fatherNameBangla:
            student.fatherNameBangla || student.fatherNameEnglish || "N/A",
          fatherNameEnglish: student.fatherNameEnglish || "N/A",
          studentImage: student.studentImage || "",
          photoUrl: student.studentImage || "",
          sessionYear: sanitizeYear(student.sessionYear, "২০২৬"),
          divisionName,
          divisionKey,
          className,
          academyType,
          upazila: currentAddr?.thana || permAddr?.thana || "N/A",
          district: currentAddr?.district || permAddr?.district || "N/A",
          hallNo:
            seatPlan?.room ||
            seatPlan?.building ||
            seatPlan?.hallNo ||
            studentSeatPlan?.hallNo ||
            "১",
          seatNo:
            seatPlan?.seatNo ||
            studentSeatPlan?.seatNo ||
            "১",
          examName,
          examTime:
            routine?.note || "সকাল ৯:০০ টা হইতে দুপুর ১২:০০ টা পর্যন্ত",
          examCenter: admitCardSettings.examCenter,
          routine: routineList.length > 0 ? routineList : null,
          instructions: admitCardSettings.instructions,
          signatures: admitCardSettings.signatures,
        };
      });

      res.status(200).json({
        success: true,
        count: admitCards.length,
        data: admitCards,
      });
    } catch (error) {
      console.error("Fetch Admit Cards Error:", error);
      res.status(500).json({
        success: false,
        message: "সার্ভারে এডমিট কার্ডের তথ্য প্রস্তুত করতে সমস্যা হয়েছে।",
        error: error.message,
      });
    }
  });

  /**
   * নির্দিষ্ট এক শিক্ষার্থীর এডমিট কার্ড পাওয়ার API
   * Endpoint: GET /api/admit-cards/:id
   */
  router.get("/api/admit-cards/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const { examName } = req.query;

      if (!examName) {
        return res.status(400).json({
          success: false,
          message: "examName প্রয়োজন।",
        });
      }

      const student = await prisma.student.findFirst({
        where: {
          OR: [{ id: String(id) }, { studentId: String(id) }],
        },
      });

      if (!student) {
        return res.status(404).json({
          success: false,
          message: "শিক্ষার্থী পাওয়া যায়নি।",
        });
      }

      const routines = await prisma.routine.findMany({
        where: { examTitle: { equals: examName, mode: "insensitive" } },
      });

      const seatPlan = await prisma.seatPlan.findFirst({
        where: {
          OR: [
            { studentId: student.studentId },
            { studentId: student.id },
          ],
        },
      });

      let settingRecord = await prisma.setting.findUnique({
        where: { type: "admit_card_settings" },
      });

      let admitCardSettings;
      if (!settingRecord || !settingRecord.data) {
        admitCardSettings = {
          type: "admit_card_settings",
          examCenter: "আল-সালাম আইডিয়াল মাদরাসাহ, হবিগঞ্জ",
          instructions: [
            "পরীক্ষা শুরু হওয়ার ২০ মিনিট পূর্বে পরীক্ষা কক্ষে প্রবেশ করে নিজ আসনে বসতে হবে",
            "এডমিট কার্ড, আইডি কার্ড সাথে নিয়ে আসতে হবে",
            "মাদরাসার ড্রেস পরে আসতে হবে",
            "কলম/পেন্সিল, রাবারসহ প্রয়োজনীয় জিনিস সাথে আনতে হবে",
          ],
          signatures: {
            principal: "/principle's_signature.jpg",
            controller: "/principle's_signature.jpg",
          },
        };
      } else {
        admitCardSettings = settingRecord.data;
      }

      let divisionKey = "none";
      let divisionName = "অন্যান্য";
      let className = "N/A";
      let academyType = "";

      const preHifz = typeof student.divisionPreHifz === "object" ? student.divisionPreHifz : {};
      const hifz = typeof student.divisionHifz === "object" ? student.divisionHifz : {};
      const academy = typeof student.divisionAcademy === "object" ? student.divisionAcademy : {};
      const officeUse = typeof student.officeUse === "object" ? student.officeUse : {};

      if (preHifz?.active) {
        divisionKey = "preHifz";
        divisionName = "প্রি-হিফজ";
        className = preHifz.class || "N/A";
      } else if (hifz?.active) {
        divisionKey = "hifz";
        divisionName = "হিফজ";
        className = hifz.class || "N/A";
      } else if (academy?.active) {
        divisionKey = "academy";
        divisionName = "একাডেমিক";
        className = academy.class || "N/A";
        academyType = academy.academyType || "";
      } else {
        className = officeUse?.recommendedClass || student.className || "N/A";
      }

      const routine =
        routines.find(
          (r) => r.division === divisionKey || r.division === "all",
        ) || routines[0];

      let routineList = [];
      if (
        routine &&
        Array.isArray(routine.dates) &&
        Array.isArray(routine.routineData)
      ) {
        const classRoutine = routine.routineData.find(
          (r) =>
            r.class === className ||
            r.class?.toLowerCase() === className?.toLowerCase(),
        );

        if (classRoutine && classRoutine.subjects) {
          routineList = routine.dates
            .map((d) => {
              const subject = classRoutine.subjects[d.id];
              return {
                date: d.gregorian,
                day: d.day,
                subject: subject || "",
              };
            })
            .filter(
              (row) =>
                row.subject &&
                row.subject.trim() !== "" &&
                row.subject !== "—",
            );
        }
      }

      const currentAddr = typeof student.currentAddress === "object" ? student.currentAddress : {};
      const permAddr = typeof student.permanentAddress === "object" ? student.permanentAddress : {};
      const studentSeatPlan = typeof student.seatPlan === "object" ? student.seatPlan : {};

      const admitCard = {
        _id: student.id,
        id: student.id,
        studentId: student.studentId,
        roll:
          officeUse?.rollNumber ||
          student.roll ||
          seatPlan?.roll ||
          "N/A",
        studentNameBangla:
          student.studentNameBangla || student.studentNameEnglish || "N/A",
        studentNameEnglish: student.studentNameEnglish || "N/A",
        fatherNameBangla:
          student.fatherNameBangla || student.fatherNameEnglish || "N/A",
        fatherNameEnglish: student.fatherNameEnglish || "N/A",
        studentImage: student.studentImage || "",
        photoUrl: student.studentImage || "",
        sessionYear: sanitizeYear(student.sessionYear, "২০২৬"),
        divisionName,
        divisionKey,
        className,
        academyType,
        upazila: currentAddr?.thana || permAddr?.thana || "N/A",
        district: currentAddr?.district || permAddr?.district || "N/A",
        hallNo:
          seatPlan?.room ||
          seatPlan?.building ||
          seatPlan?.hallNo ||
          studentSeatPlan?.hallNo ||
          "১",
        seatNo:
          seatPlan?.seatNo ||
          studentSeatPlan?.seatNo ||
          "১",
        examName,
        examTime:
          routine?.note || "সকাল ৯:০০ টা হইতে দুপুর ১২:০০ টা পর্যন্ত",
        examCenter: admitCardSettings.examCenter,
        routine: routineList.length > 0 ? routineList : null,
        instructions: admitCardSettings.instructions,
        signatures: admitCardSettings.signatures,
      };

      res.status(200).json({ success: true, data: admitCard });
    } catch (error) {
      console.error("Fetch Single Admit Card Error:", error);
      res.status(500).json({
        success: false,
        message: "সার্ভারে এডমিট কার্ডের তথ্য প্রস্তুত করতে সমস্যা হয়েছে।",
        error: error.message,
      });
    }
  });

  return router;
}

module.exports = admitCardRoutes;
