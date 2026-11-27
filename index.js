require("dotenv").config();

const express = require("express");
const cors = require("cors");

// 1. Config & Utilities
const { corsOptions, handlePreflight } = require("./config/corsOptions");
const { database, collections, connectDB } = require("./config/db");
const { createAuthHelpers } = require("./utils/authHelpers");
const { errorHandler, notFoundHandler } = require("./middleware/errorHandler");

// 2. Modular Feature Routers
const studentRoutes = require("./routes/studentRoutes");
const admissionRoutes = require("./routes/admissionRoutes");
const admitCardRoutes = require("./routes/admitCardRoutes");
const attendanceRoutes = require("./routes/attendanceRoutes");
const examRoutes = require("./routes/examRoutes");
const galleryRoutes = require("./routes/galleryRoutes");
const financeRoutes = require("./routes/financeRoutes");
const teacherRoutes = require("./routes/teacherRoutes");
const staffRoutes = require("./routes/staffRoutes");
const userRoutes = require("./routes/userRoutes");
const authRoutes = require("./routes/authRoutes");
const routineRoutes = require("./routes/routineRoutes");
const syllabusRoutes = require("./routes/syllabusRoutes");
const resultRoutes = require("./routes/resultRoutes");
const parentFeedbackRoutes = require("./routes/parentFeedbackRoutes");

// 3. Domain Modules
const administrationRoutes = require("./routes/administrationRoutes");
const noticeRoutes = require("./routes/noticeRoutes");
const smartClassroomRoutes = require("./routes/smartClassroomRoutes");
const parentRoutes = require("./routes/parentRoutes");

const app = express();
const port = process.env.PORT || 8000;

// 4. Global Middleware Configurations (CORS & Preflight First)
app.use(handlePreflight);
app.use(cors(corsOptions));
app.use(express.json());

// 5. Auth & RBAC Helper Initialization
const authHelpers = createAuthHelpers(collections);

// 6. Mount Modular Domain Feature Routers (Synchronous Initialization for Serverless)
app.use(studentRoutes(collections, authHelpers, database));
app.use(admissionRoutes(collections, authHelpers, database));
app.use(admitCardRoutes(collections, authHelpers, database));
app.use(attendanceRoutes(collections, authHelpers, database));
app.use(examRoutes(collections, authHelpers, database));
app.use(galleryRoutes(collections, authHelpers, database));
app.use(financeRoutes(collections, authHelpers, database));
app.use(teacherRoutes(collections, authHelpers, database));
app.use(staffRoutes(collections, authHelpers, database));
app.use(userRoutes(collections, authHelpers, database));
app.use(authRoutes(collections, authHelpers, database));
app.use(routineRoutes(collections, authHelpers, database));
app.use(syllabusRoutes(collections, authHelpers, database));
app.use(resultRoutes(collections, authHelpers, database));
app.use(parentFeedbackRoutes(collections, authHelpers, database));

// 7. Mount Existing Domain Modules
administrationRoutes(app, database);
noticeRoutes(app, database);
smartClassroomRoutes(app, database);
parentRoutes(app, database);

// 8. Health Check / Root Endpoint
app.get("/", (req, res) => {
  res.send("As-Salam Ideal Madrasah (AIM) Server is Running!");
});

// 9. Global Error Handler & 404 Fallback
app.use(notFoundHandler);
app.use(errorHandler);

// 10. Local Development Server Execution Guard (Ignored on Vercel Serverless)
if (require.main === module) {
  connectDB()
    .then(() => {
      app.listen(port, () => {
        console.log(`Server is running on port: ${port}`);
      });
    })
    .catch((err) => {
      console.error("ডাটাবেস কানেকশন ত্রুটি:", err);
    });
}

// 11. Export Express App for Vercel Serverless Runtime
module.exports = app;

