const { prisma: defaultPrisma } = require("../config/prisma");

function administrationRoutes(app, db) {
  const prisma = db?.user ? db : defaultPrisma;

  // 1. GET /api/admin/users - Fetch users with pagination and search filters
  app.get("/api/admin/users", async (req, res) => {
    try {
      const { page = 1, limit = 10, search = "", role = "all", status = "all" } = req.query;

      const where = {};
      const andClauses = [];

      if (search && search.trim()) {
        const cleanSearch = search.trim();
        andClauses.push({
          OR: [
            { name: { contains: cleanSearch, mode: "insensitive" } },
            { email: { contains: cleanSearch, mode: "insensitive" } },
            { phone: { contains: cleanSearch, mode: "insensitive" } },
          ],
        });
      }

      if (role && role !== "all") {
        andClauses.push({
          role: { equals: role.trim(), mode: "insensitive" },
        });
      }

      if (status && status !== "all") {
        if (status === "banned") {
          andClauses.push({
            OR: [{ isBanned: true }, { status: "banned" }],
          });
        } else if (status === "active") {
          andClauses.push({
            isBanned: false,
            status: { not: "banned" },
          });
        }
      }

      if (andClauses.length > 0) {
        where.AND = andClauses;
      }

      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 10));
      const skip = (pageNum - 1) * limitNum;

      const [rawUsers, total] = await Promise.all([
        prisma.user.findMany({
          where,
          skip,
          take: limitNum,
          orderBy: { createdAt: "desc" },
        }),
        prisma.user.count({ where }),
      ]);

      const users = rawUsers.map((u) => ({
        id: String(u.id),
        _id: String(u.id),
        name: u.name || "N/A",
        email: u.email || "",
        role: u.role || "student",
        isBanned: Boolean(u.isBanned || u.status === "banned"),
        status: u.isBanned || u.status === "banned" ? "banned" : "active",
        permissions: Array.isArray(u.permissions) ? u.permissions : [],
        image: u.image || "",
        createdAt: u.createdAt || null,
        updatedAt: u.updatedAt || null,
      }));

      res.json({
        success: true,
        users,
        total,
        page: pageNum,
        totalPages: Math.ceil(total / limitNum) || 1,
        limit: limitNum,
      });
    } catch (error) {
      console.error("Fetch admin users error:", error);
      res.status(500).json({ success: false, message: "Failed to fetch users", error: error.message });
    }
  });

  // 2. PATCH /api/admin/users/:id/role - Update primary role
  app.patch("/api/admin/users/:id/role", async (req, res) => {
    try {
      const { id } = req.params;
      const { role } = req.body;

      if (!role || typeof role !== "string") {
        return res.status(400).json({ success: false, message: "Valid role is required" });
      }

      const cleanRole = role.trim().toLowerCase();
      const user = await prisma.user.findUnique({
        where: { id: String(id) },
      });

      if (!user) {
        return res.status(404).json({ success: false, message: "User not found" });
      }

      await prisma.user.update({
        where: { id: user.id },
        data: {
          role: cleanRole,
          updatedAt: new Date(),
        },
      });

      res.json({
        success: true,
        message: `Role updated to '${cleanRole}' successfully`,
        role: cleanRole,
      });
    } catch (error) {
      console.error("Update user role error:", error);
      res.status(500).json({ success: false, message: "Failed to update role", error: error.message });
    }
  });

  // 3. PATCH /api/admin/users/:id/permissions - Update permissions array
  app.patch("/api/admin/users/:id/permissions", async (req, res) => {
    try {
      const { id } = req.params;
      const { permissions } = req.body;

      if (!Array.isArray(permissions)) {
        return res.status(400).json({ success: false, message: "Permissions must be an array" });
      }

      const cleanPermissions = [...new Set(permissions.map((p) => String(p).trim()).filter(Boolean))];
      const user = await prisma.user.findUnique({
        where: { id: String(id) },
      });

      if (!user) {
        return res.status(404).json({ success: false, message: "User not found" });
      }

      await prisma.user.update({
        where: { id: user.id },
        data: {
          permissions: cleanPermissions,
          updatedAt: new Date(),
        },
      });

      res.json({
        success: true,
        message: "Permissions updated successfully",
        permissions: cleanPermissions,
      });
    } catch (error) {
      console.error("Update permissions error:", error);
      res.status(500).json({ success: false, message: "Failed to update permissions", error: error.message });
    }
  });

  // 4. PATCH /api/admin/users/:id/status - Toggle account status (banned/active)
  app.patch("/api/admin/users/:id/status", async (req, res) => {
    try {
      const { id } = req.params;
      const { isBanned, status } = req.body;

      const isBanState = isBanned !== undefined ? Boolean(isBanned) : status === "banned";
      const statusValue = isBanState ? "banned" : "active";

      const user = await prisma.user.findUnique({
        where: { id: String(id) },
      });

      if (!user) {
        return res.status(404).json({ success: false, message: "User not found" });
      }

      await prisma.user.update({
        where: { id: user.id },
        data: {
          isBanned: isBanState,
          status: statusValue,
          updatedAt: new Date(),
        },
      });

      res.json({
        success: true,
        message: `Account status updated to '${statusValue}' successfully`,
        isBanned: isBanState,
        status: statusValue,
      });
    } catch (error) {
      console.error("Update user status error:", error);
      res.status(500).json({ success: false, message: "Failed to update user status", error: error.message });
    }
  });

  // 5. DELETE /api/admin/users/:id - Permanent removal
  app.delete("/api/admin/users/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const user = await prisma.user.findUnique({
        where: { id: String(id) },
      });

      if (!user) {
        return res.status(404).json({ success: false, message: "User not found" });
      }

      await prisma.user.delete({
        where: { id: user.id },
      });

      res.json({
        success: true,
        message: "User permanently removed successfully",
      });
    } catch (error) {
      console.error("Delete user error:", error);
      res.status(500).json({ success: false, message: "Failed to delete user", error: error.message });
    }
  });
}

module.exports = administrationRoutes;
