const express = require("express");
const { prisma: defaultPrisma } = require("../config/prisma");
const { serializeDoc, serializeList } = require("../utils/prismaHelpers");
const { requireAdmin } = require("../middleware/authMiddleware");

function galleryRoutes(collections, authHelpers = {}) {
  const router = express.Router();
  const prisma = defaultPrisma;
  const adminOnly = requireAdmin(authHelpers.getAuthUser || (async () => null));

  /**
   * গ্যালারিতে ছবি/ভিডিও আপলোড করার API (শুধুমাত্র অ্যাডমিন)
   * Endpoint: POST /api/gallery
   */
  router.post("/api/gallery", adminOnly, async (req, res) => {
    try {
      const { title, type, url, src, caption } = req.body;
      const mediaUrl = url || src || "";
      const mediaType = (type || "photo").toLowerCase();

      const created = await prisma.galleryItem.create({
        data: {
          title: title || "",
          type: mediaType,
          url: mediaUrl,
          caption: caption || "",
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });

      res.status(201).json({
        success: true,
        message: "আইটেমটি গ্যালারিতে সফলভাবে যোগ করা হয়েছে!",
        insertedId: created.id,
        item: serializeDoc(created),
      });
    } catch (error) {
      console.error("Gallery create error:", error);
      res
        .status(500)
        .json({ success: false, message: "সার্ভারে সমস্যা হয়েছে।" });
    }
  });

  /**
   * গ্যালারির সকল ছবি ও ভিডিও পাওয়ার API
   * Endpoint: GET /api/gallery
   */
  router.get("/api/gallery", async (req, res) => {
    try {
      const items = await prisma.galleryItem.findMany({
        orderBy: { createdAt: "desc" },
      });

      const serializedItems = serializeList(items);
      const photos = serializedItems.filter((item) => item.type === "photo");
      const videos = serializedItems.filter((item) => item.type === "video");

      res.json({ success: true, photos, videos });
    } catch (error) {
      console.error("Gallery get error:", error);
      res
        .status(500)
        .json({ success: false, message: "ডাটা আনা সম্ভব হয়নি।" });
    }
  });

  /**
   * গ্যালারি থেকে আইটেম মুছে ফেলার API (শুধুমাত্র অ্যাডমিন)
   * Endpoint: DELETE /api/gallery/:id
   */
  router.delete("/api/gallery/:id", adminOnly, async (req, res) => {
    try {
      const id = String(req.params.id);
      if (!id || !id.trim()) {
        return res
          .status(400)
          .json({ success: false, message: "অকার্যকর আইডি ফর্ম্যাট।" });
      }

      const existing = await prisma.galleryItem.findUnique({
        where: { id: id.trim() },
      });

      if (!existing) {
        return res
          .status(404)
          .json({ success: false, message: "আইটেমটি খুঁজে পাওয়া যায়নি।" });
      }

      await prisma.galleryItem.delete({
        where: { id: existing.id },
      });

      res.json({
        success: true,
        message: "মিডিয়াটি সফলভাবে মুছে ফেলা হয়েছে।",
      });
    } catch (error) {
      console.error("Gallery delete error:", error);
      res
        .status(500)
        .json({ success: false, message: "সার্ভারে সমস্যা হয়েছে।" });
    }
  });

  return router;
}

module.exports = galleryRoutes;
