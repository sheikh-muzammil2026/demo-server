const express = require("express");
const { prisma: defaultPrisma } = require("../config/prisma");
const { serializeDoc, serializeList, sanitizeYear } = require("../utils/prismaHelpers");

function admissionRoutes(collections, helpers) {
  const router = express.Router();
  const prisma = collections?.admission ? collections : defaultPrisma;

  /**
   * নতুন ভর্তি আবেদন সাবমিট করার API
   * Endpoint: POST /api/admissions
   */
  router.post("/api/admissions", async (req, res) => {
    try {
      const newApplication = { ...req.body };

      if (newApplication.sessionYear) {
        newApplication.sessionYear = sanitizeYear(
          newApplication.sessionYear,
          "২০২৬",
        );
      }

      delete newApplication.id;
      delete newApplication._id;

      newApplication.studentId = "Pending";
      newApplication.status = "Pending";
      newApplication.activity = newApplication.activity || "active";
      newApplication.createdAt = new Date();
      newApplication.updatedAt = new Date();

      const created = await prisma.admission.create({
        data: newApplication,
      });

      res.status(201).json({
        success: true,
        message: "ভর্তি ফরমটি সফলভাবে ডাটাবেজে সংরক্ষিত হয়েছে!",
        insertedId: created.id,
      });
    } catch (error) {
      console.error("ডাটা সেভ করতে সমস্যা হয়েছে:", error);
      res.status(500).json({
        success: false,
        message: "সার্ভারে কোনো সমস্যা হয়েছে, আবার চেষ্টা করুন।",
      });
    }
  });

  /**
   * সকল ভর্তি আবেদনপত্র পাওয়ার API
   * Endpoint: GET /api/admissions
   */
  router.get("/api/admissions", async (req, res) => {
    try {
      const rawApplications = await prisma.admission.findMany({
        orderBy: { createdAt: "desc" },
      });
      res.json({ success: true, data: serializeList(rawApplications) });
    } catch (error) {
      console.error("Fetch admissions error:", error);
      res.status(500).json({
        success: false,
        message: "আবেদনপত্র নিয়ে আসতে সমস্যা হয়েছে।",
      });
    }
  });

  /**
   * ভর্তি আবেদন স্ট্যাটাস পরিবর্তন এবং অনুমোদিত হলে আইডি তৈরি করার API
   * Endpoint: PATCH /api/admissions/:id
   */
  router.patch("/api/admissions/:id", async (req, res) => {
    try {
      const id = String(req.params.id);
      const { status } = req.body;

      const existingStudent = await prisma.admission.findFirst({
        where: {
          OR: [{ id }, { studentId: id }],
        },
      });

      if (!existingStudent) {
        return res
          .status(404)
          .json({ success: false, message: "আবেদনটি পাওয়া যায়নি।" });
      }

      const updateData = { status, updatedAt: new Date() };

      if (
        status === "Approved" &&
        (existingStudent.studentId === "Pending" || !existingStudent.studentId)
      ) {
        let nextIdNumber;

        // চেক করা কোনো রিসাইকেল করার মত আইডি আছে কি না
        const reusableId = await prisma.deletedStudentId.findFirst({
          orderBy: { sequenceValue: "asc" },
        });

        if (reusableId) {
          nextIdNumber = reusableId.sequenceValue;
          await prisma.deletedStudentId.delete({
            where: { id: reusableId.id },
          }).catch(() => {});
        } else {
          const counterResult = await prisma.counter.upsert({
            where: { id: "studentId" },
            create: { id: "studentId", sequenceValue: 1 },
            update: { sequenceValue: { increment: 1 } },
          });
          nextIdNumber = counterResult.sequenceValue;
        }

        const formattedSequence = String(nextIdNumber).padStart(2, "0");
        const generatedStudentId = `04${formattedSequence}`;
        updateData.studentId = generatedStudentId;
      }

      const updatedStudent = await prisma.admission.update({
        where: { id: existingStudent.id },
        data: updateData,
      });

      if (status === "Approved") {
        // Sync to students table
        const studentPayload = { ...updatedStudent };
        delete studentPayload.id;

        await prisma.student.upsert({
          where: { studentId: updatedStudent.studentId },
          create: studentPayload,
          update: studentPayload,
        });
      } else {
        // If updated to a non-Approved status, remove from students table
        if (updatedStudent.studentId && updatedStudent.studentId !== "Pending") {
          await prisma.student.deleteMany({
            where: { studentId: updatedStudent.studentId },
          }).catch(() => {});
        }
      }

      res.json({
        success: true,
        message: `আবেদনটি সফলভাবে ${status === "Approved" ? "অনুমোদন" : "আপডেট"} করা হয়েছে।`,
        studentId: updatedStudent.studentId,
      });
    } catch (error) {
      console.error("স্ট্যাটাস আপডেট করতে সমস্যা হয়েছে:", error);
      res
        .status(500)
        .json({ success: false, message: "সার্ভারে সমস্যা হয়েছে।" });
    }
  });

  /**
   * ভর্তি আবেদন মুছে ফেলা এবং স্টুডেন্ট আইডি রিসাইকেল করার API
   * Endpoint: DELETE /api/admissions/:id
   */
  router.delete("/api/admissions/:id", async (req, res) => {
    try {
      const id = String(req.params.id);
      const student = await prisma.admission.findFirst({
        where: {
          OR: [{ id }, { studentId: id }],
        },
      });

      if (!student) {
        return res
          .status(404)
          .json({ success: false, message: "আবেদনটি খুঁজে পাওয়া যায়নি।" });
      }

      if (
        student.status === "Approved" &&
        student.studentId &&
        student.studentId.startsWith("04")
      ) {
        const rawSeqNumber = parseInt(student.studentId.slice(2), 10);
        if (!isNaN(rawSeqNumber)) {
          await prisma.deletedStudentId.create({
            data: {
              sequenceValue: rawSeqNumber,
              deletedAt: new Date(),
            },
          }).catch(() => {});
        }
      }

      await prisma.admission.delete({
        where: { id: student.id },
      });

      if (student.studentId && student.studentId !== "Pending") {
        await prisma.student.deleteMany({
          where: { studentId: student.studentId },
        }).catch(() => {});
      }

      res.json({
        success: true,
        message:
          "ভর্তি আবেদনটি সফলভাবে মুছে ফেলা হয়েছে এবং আইডিটি পুনরায় ব্যবহারের জন্য খালি করা হয়েছে।",
      });
    } catch (error) {
      console.error("আবেদন মুছতে সমস্যা হয়েছে:", error);
      res.status(500).json({
        success: false,
        message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন।",
      });
    }
  });

  /**
   * নির্দিষ্ট ভর্তি আবেদনের ডাটা লোড করার API
   * Endpoint: GET /api/admissions/edit/:id
   */
  router.get("/api/admissions/edit/:id", async (req, res) => {
    try {
      const id = String(req.params.id);
      const student = await prisma.admission.findFirst({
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
      console.error("GET Error:", error);
      res
        .status(500)
        .json({ success: false, message: "সার্ভারে সমস্যা হয়েছে।" });
    }
  });

  /**
   * ভর্তি আবেদন আপডেট করার API
   * Endpoint: PUT /api/admissions/edit/:id
   */
  router.put("/api/admissions/edit/:id", async (req, res) => {
    try {
      const id = String(req.params.id);
      const { _id, id: bodyId, createdAt, updatedAt, ...updateData } = req.body;

      if (updateData.sessionYear) {
        updateData.sessionYear = sanitizeYear(updateData.sessionYear, "২০২৬");
      }

      const existing = await prisma.admission.findFirst({
        where: {
          OR: [{ id }, { studentId: id }],
        },
      });

      if (!existing) {
        return res.status(404).json({
          success: false,
          message: "শিক্ষার্থীর তথ্য পাওয়া যায়নি।",
        });
      }

      const updatedAdmission = await prisma.admission.update({
        where: { id: existing.id },
        data: {
          ...updateData,
          updatedAt: new Date(),
        },
      });

      if (
        updatedAdmission.status === "Approved" &&
        updatedAdmission.studentId &&
        updatedAdmission.studentId !== "Pending"
      ) {
        const studentPayload = { ...updatedAdmission };
        delete studentPayload.id;

        await prisma.student.upsert({
          where: { studentId: updatedAdmission.studentId },
          create: studentPayload,
          update: studentPayload,
        });
      }

      res.json({
        success: true,
        message: "শিক্ষার্থীর প্রোফাইল সফলভাবে আপডেট করা হয়েছে।",
      });
    } catch (error) {
      console.error("PUT Error:", error);
      res
        .status(500)
        .json({ success: false, message: "সার্ভারে সমস্যা হয়েছে।" });
    }
  });

  /**
   * ভর্তি নির্দেশিকা ও সেটিংস সংরক্ষণ API
   * Endpoint: PUT /api/admission-settings
   */
  router.put("/api/admission-settings", async (req, res) => {
    try {
      const { _id, id, type, ...settingsData } = req.body;

      await prisma.setting.upsert({
        where: { type: "admission_guideline" },
        create: {
          type: "admission_guideline",
          data: settingsData,
          updatedAt: new Date(),
        },
        update: {
          data: settingsData,
          updatedAt: new Date(),
        },
      });

      res.json({
        success: true,
        message: "ভর্তি নির্দেশিকা সফলভাবে আপডেট হয়েছে!",
      });
    } catch (error) {
      console.error("সেটিংস আপডেট করার ত্রুটি:", error);
      res
        .status(500)
        .json({ success: false, message: "সেটিংস আপডেট করা যায়নি।" });
    }
  });

  /**
   * ভর্তি নির্দেশিকা ও সেটিংস লোড API
   * Endpoint: GET /api/admission-settings
   */
  router.get("/api/admission-settings", async (req, res) => {
    try {
      const settings = await prisma.setting.findUnique({
        where: { type: "admission_guideline" },
      });

      if (!settings || !settings.data) {
        return res.json({ success: true, data: {} });
      }

      const merged = {
        id: settings.id,
        _id: settings.id,
        type: settings.type,
        ...(typeof settings.data === "object" ? settings.data : {}),
      };

      res.json({ success: true, data: serializeDoc(merged) });
    } catch (error) {
      console.error("Get admission settings error:", error);
      res
        .status(500)
        .json({ success: false, message: "ডাটা লোড করা সম্ভব হয়নি।" });
    }
  });

  return router;
}

module.exports = admissionRoutes;
