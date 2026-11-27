require("dotenv").config();
const { prisma } = require("./prisma");
const { Prisma } = require("@prisma/client");
const { serializeDoc, serializeList, getIdFilter } = require("../utils/prismaHelpers");

// Map of model name -> Map of field name -> field info
const MODEL_FIELDS_MAP = new Map();
if (Prisma && Prisma.dmmf && Prisma.dmmf.datamodel && Array.isArray(Prisma.dmmf.datamodel.models)) {
  for (const m of Prisma.dmmf.datamodel.models) {
    const fieldMap = new Map();
    for (const f of m.fields) {
      fieldMap.set(f.name, f);
    }
    MODEL_FIELDS_MAP.set(m.name.toLowerCase(), fieldMap);
  }
}

// Mapping from MongoDB collection names to Prisma model delegates
const COLLECTION_MODEL_MAP = {
  admissions: "admission",
  counters: "counter",
  students: "student",
  deleted_student_ids: "deletedStudentId",
  gallery: "galleryItem",
  settings: "setting",
  finance_funds: "financeFund",
  fee_structures: "feeStructure",
  finance_receipts: "financeReceipt",
  marks: "mark",
  exams: "exam",
  fees: "fee",
  routine: "routine",
  routines: "routine",
  seat_plan: "seatPlan",
  seat_plans: "seatPlan",
  finance_incomes: "financeIncome",
  finance_expenses: "financeExpense",
  finance_categories: "financeCategory",
  teachers: "teacher",
  user: "user",
  users: "user",
  account: "account",
  accounts: "account",
  verification_tokens: "verificationToken",
  syllabus: "syllabus",
  students_attendance: "studentAttendance",
  staff: "staff",
  staffs: "staff",
  staffattendance: "staffAttendance",
  teacherattendance: "teacherAttendance",
  parent_feedbacks: "parentFeedback",
  teacher_feedbacks: "teacherFeedback",
  notices: "notice",
};

/**
 * Converts MongoDB-style filter objects to Prisma-compatible WHERE input
 */
function mongoFilterToPrismaWhere(filter = {}, modelName = "") {
  if (!filter || typeof filter !== "object" || Object.keys(filter).length === 0) {
    return {};
  }

  const where = {};
  const andClauses = [];

  for (const [key, value] of Object.entries(filter)) {
    if (key === "$or" && Array.isArray(value)) {
      andClauses.push({
        OR: value.map((f) => mongoFilterToPrismaWhere(f, modelName)),
      });
      continue;
    }

    if (key === "$and" && Array.isArray(value)) {
      andClauses.push({
        AND: value.map((f) => mongoFilterToPrismaWhere(f, modelName)),
      });
      continue;
    }

    // Handle _id to id mapping
    let targetField = key === "_id" ? "id" : key;

    const modelFieldMap = modelName ? MODEL_FIELDS_MAP.get(String(modelName).toLowerCase()) : null;
    const fieldDef = modelFieldMap ? modelFieldMap.get(targetField) : null;

    // Handle Json fields receiving primitive query values (e.g. permissions: "teacher")
    if (
      fieldDef &&
      fieldDef.type === "Json" &&
      (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    ) {
      andClauses.push({
        OR: [
          { [targetField]: { array_contains: value } },
          { [targetField]: { equals: value } },
        ],
      });
      continue;
    }

    // Handle nested dot notation for JSON fields (e.g. "records.studentId")
    if (targetField.includes(".")) {
      const parts = targetField.split(".");
      const rootField = parts[0];
      const jsonPath = parts.slice(1);
      // Prisma JSON filter
      if (value && typeof value === "object" && value.$regex) {
        // Regex on JSON is best checked via string contains or loose match
        andClauses.push({
          [rootField]: { path: jsonPath, not: null },
        });
      } else {
        andClauses.push({
          [rootField]: { path: jsonPath, equals: value },
        });
      }
      continue;
    }

    if (value === null || value === undefined) {
      where[targetField] = null;
      continue;
    }

    // MongoDB ObjectId instances
    if (typeof value === "object" && value.constructor && value.constructor.name === "ObjectId") {
      where[targetField] = String(value);
      continue;
    }

    // RegExp matching: e.g. { $regex: /^...$/i }
    if (value instanceof RegExp) {
      const str = value.source.replace(/^\^/, "").replace(/\$$/, "");
      where[targetField] = { contains: str, mode: "insensitive" };
      continue;
    }

    if (typeof value === "object" && !Array.isArray(value)) {
      // { $regex: '...', $options: 'i' }
      if (value.$regex !== undefined) {
        let pattern = value.$regex instanceof RegExp ? value.$regex.source : String(value.$regex);
        const startsWithAnchor = pattern.startsWith("^");
        const endsWithAnchor = pattern.endsWith("$");
        pattern = pattern.replace(/^\^/, "").replace(/\$$/, "");

        if (startsWithAnchor && endsWithAnchor) {
          where[targetField] = { equals: pattern, mode: "insensitive" };
        } else if (startsWithAnchor) {
          where[targetField] = { startsWith: pattern, mode: "insensitive" };
        } else {
          where[targetField] = { contains: pattern, mode: "insensitive" };
        }
        continue;
      }

      // { $in: [...] }
      if (Array.isArray(value.$in)) {
        const cleanValues = value.$in.map((v) =>
          v && typeof v === "object" && v.constructor && v.constructor.name === "ObjectId" ? String(v) : v
        );
        where[targetField] = { in: cleanValues };
        continue;
      }

      // { $nin: [...] }
      if (Array.isArray(value.$nin)) {
        where[targetField] = { notIn: value.$nin };
        continue;
      }

      // { $ne: ... }
      if (value.$ne !== undefined) {
        where[targetField] = { not: value.$ne };
        continue;
      }

      // { $exists: boolean }
      if (value.$exists !== undefined) {
        if (value.$exists) {
          where[targetField] = { not: null };
        } else {
          where[targetField] = null;
        }
        continue;
      }

      // Range operators: $gt, $gte, $lt, $lte
      const rangeOp = {};
      if (value.$gt !== undefined) rangeOp.gt = value.$gt;
      if (value.$gte !== undefined) rangeOp.gte = value.$gte;
      if (value.$lt !== undefined) rangeOp.lt = value.$lt;
      if (value.$lte !== undefined) rangeOp.lte = value.$lte;

      if (Object.keys(rangeOp).length > 0) {
        where[targetField] = rangeOp;
        continue;
      }
    }

    // Scalar exact match
    where[targetField] = value;
  }

  if (andClauses.length > 0) {
    where.AND = andClauses;
  }

  return where;
}

function matchesFilter(doc, filter) {
  if (!filter || Object.keys(filter).length === 0) return true;
  for (const [k, v] of Object.entries(filter)) {
    if (k === "$or" && Array.isArray(v)) {
      if (!v.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (k === "$and" && Array.isArray(v)) {
      if (!v.every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const docVal = doc[k === "_id" ? "_id" : k];
    if (v === null || v === undefined) {
      if (docVal !== null && docVal !== undefined) return false;
    } else if (typeof v === "object" && !Array.isArray(v)) {
      if (v.$ne !== undefined && docVal === v.$ne) return false;
      if (v.$gt !== undefined && !(docVal > v.$gt)) return false;
      if (v.$gte !== undefined && !(docVal >= v.$gte)) return false;
      if (v.$lt !== undefined && !(docVal < v.$lt)) return false;
      if (v.$lte !== undefined && !(docVal <= v.$lte)) return false;
      if (v.$in !== undefined && !v.$in.includes(docVal)) return false;
    } else {
      if (docVal !== v) return false;
    }
  }
  return true;
}

/**
 * Creates a MongoDB Collection compatibility wrapper around a Prisma model delegate
 */
function createCollectionAdapter(collectionName) {
  const modelKey = COLLECTION_MODEL_MAP[collectionName.toLowerCase()] || collectionName;
  const delegate = prisma[modelKey];

  if (!delegate) {
    console.warn(`[PrismaAdapter] No Prisma delegate found for collection "${collectionName}" (mapped to "${modelKey}")`);
  }

  return {
    get name() {
      return collectionName;
    },

    async findOne(filter = {}) {
      if (!delegate) return null;
      try {
        const where = mongoFilterToPrismaWhere(filter, modelKey);
        const result = await delegate.findFirst({ where });
        return serializeDoc(result);
      } catch (err) {
        console.error(`[PrismaAdapter ${collectionName}.findOne] error:`, err.message);
        return null;
      }
    },

    find(filter = {}, options = {}) {
      let where = mongoFilterToPrismaWhere(filter, modelKey);
      let orderBy = undefined;
      let skip = undefined;
      let take = undefined;
      let select = undefined;

      const cursor = {
        sort(sortObj) {
          if (sortObj && typeof sortObj === "object") {
            orderBy = [];
            const validFields = MODEL_FIELDS_MAP.get(String(modelKey).toLowerCase());
            for (const [k, v] of Object.entries(sortObj)) {
              const field = k === "_id" ? "id" : k;
              if (validFields && !validFields.has(field)) {
                // Ignore sort fields that do not exist on the Prisma model
                continue;
              }
              const dir = v === -1 || v === "desc" ? "desc" : "asc";
              orderBy.push({ [field]: dir });
            }
          }
          return cursor;
        },

        skip(n) {
          if (typeof n === "number" && n >= 0) skip = n;
          return cursor;
        },

        limit(n) {
          if (typeof n === "number" && n > 0) take = n;
          return cursor;
        },

        project(fields) {
          // Keep default full select for compatibility
          return cursor;
        },

        collation() {
          return cursor;
        },

        async toArray() {
          if (!delegate) return [];
          try {
            const results = await delegate.findMany({
              where,
              orderBy: orderBy && orderBy.length > 0 ? orderBy : undefined,
              skip,
              take,
              select,
            });
            return serializeList(results);
          } catch (err) {
            console.error(`[PrismaAdapter ${collectionName}.find.toArray] error:`, err.message);
            return [];
          }
        },
      };

      return cursor;
    },

    async insertOne(doc = {}) {
      if (!delegate) return { insertedId: null };
      try {
        const payload = { ...doc };
        if (payload._id) {
          payload.id = String(payload._id);
          delete payload._id;
        }
        const created = await delegate.create({ data: payload });
        return {
          acknowledged: true,
          insertedId: created.id,
          insertedCount: 1,
        };
      } catch (err) {
        console.error(`[PrismaAdapter ${collectionName}.insertOne] error:`, err.message);
        throw err;
      }
    },

    async insertMany(docs = []) {
      if (!delegate || !Array.isArray(docs)) return { insertedCount: 0, insertedIds: [] };
      try {
        const insertedIds = [];
        for (const doc of docs) {
          const payload = { ...doc };
          if (payload._id) {
            payload.id = String(payload._id);
            delete payload._id;
          }
          const created = await delegate.create({ data: payload });
          insertedIds.push(created.id);
        }
        return {
          acknowledged: true,
          insertedCount: insertedIds.length,
          insertedIds,
        };
      } catch (err) {
        console.error(`[PrismaAdapter ${collectionName}.insertMany] error:`, err.message);
        throw err;
      }
    },

    async updateOne(filter = {}, updateDoc = {}, options = {}) {
      if (!delegate) return { matchedCount: 0, modifiedCount: 0 };
      try {
        const where = mongoFilterToPrismaWhere(filter, modelKey);
        const existing = await delegate.findFirst({ where });

        const setFields = updateDoc.$set ? { ...updateDoc.$set } : {};
        if (setFields._id) delete setFields._id;

        // Atomic increments e.g. { $inc: { currentBalance: 500 } }
        if (updateDoc.$inc) {
          for (const [incField, incVal] of Object.entries(updateDoc.$inc)) {
            setFields[incField] = { increment: incVal };
          }
        }

        if (existing) {
          await delegate.update({
            where: { id: existing.id },
            data: {
              ...setFields,
              updatedAt: new Date(),
            },
          });
          return { matchedCount: 1, modifiedCount: 1 };
        }

        if (options.upsert) {
          const onInsert = updateDoc.$setOnInsert ? { ...updateDoc.$setOnInsert } : {};
          if (onInsert._id) delete onInsert._id;

          const createData = {
            ...where,
            ...onInsert,
            ...setFields,
          };
          delete createData.AND;
          delete createData.OR;

          const created = await delegate.create({ data: createData });
          return { matchedCount: 0, modifiedCount: 1, upsertedId: created.id };
        }

        return { matchedCount: 0, modifiedCount: 0 };
      } catch (err) {
        console.error(`[PrismaAdapter ${collectionName}.updateOne] error:`, err.message);
        throw err;
      }
    },

    async updateMany(filter = {}, updateDoc = {}) {
      if (!delegate) return { matchedCount: 0, modifiedCount: 0 };
      try {
        const where = mongoFilterToPrismaWhere(filter, modelKey);
        const setFields = updateDoc.$set ? { ...updateDoc.$set } : {};
        delete setFields._id;

        const result = await delegate.updateMany({
          where,
          data: {
            ...setFields,
            updatedAt: new Date(),
          },
        });
        return {
          matchedCount: result.count,
          modifiedCount: result.count,
        };
      } catch (err) {
        console.error(`[PrismaAdapter ${collectionName}.updateMany] error:`, err.message);
        return { matchedCount: 0, modifiedCount: 0 };
      }
    },

    async deleteOne(filter = {}) {
      if (!delegate) return { deletedCount: 0 };
      try {
        const where = mongoFilterToPrismaWhere(filter, modelKey);
        const existing = await delegate.findFirst({ where });
        if (!existing) return { deletedCount: 0 };

        await delegate.delete({ where: { id: existing.id } });
        return { deletedCount: 1 };
      } catch (err) {
        console.error(`[PrismaAdapter ${collectionName}.deleteOne] error:`, err.message);
        return { deletedCount: 0 };
      }
    },

    async deleteMany(filter = {}) {
      if (!delegate) return { deletedCount: 0 };
      try {
        const where = mongoFilterToPrismaWhere(filter, modelKey);
        const result = await delegate.deleteMany({ where });
        return { deletedCount: result.count };
      } catch (err) {
        console.error(`[PrismaAdapter ${collectionName}.deleteMany] error:`, err.message);
        return { deletedCount: 0 };
      }
    },

    async countDocuments(filter = {}) {
      if (!delegate) return 0;
      try {
        const where = mongoFilterToPrismaWhere(filter, modelKey);
        return await delegate.count({ where });
      } catch (err) {
        console.error(`[PrismaAdapter ${collectionName}.countDocuments] error:`, err.message);
        return 0;
      }
    },

    async distinct(field, filter = {}) {
      if (!delegate) return [];
      try {
        const where = mongoFilterToPrismaWhere(filter, modelKey);
        const records = await delegate.findMany({
          where,
          select: { [field]: true },
          distinct: [field],
        });
        return records.map((r) => r[field]).filter((v) => v !== undefined && v !== null);
      } catch (err) {
        console.error(`[PrismaAdapter ${collectionName}.distinct] error:`, err.message);
        return [];
      }
    },

    async findOneAndUpdate(filter = {}, update = {}, options = {}) {
      if (!delegate) return null;
      try {
        // Special sequence increment for counters
        if (modelKey === "counter" && (filter._id || filter.id)) {
          const counterId = String(filter._id || filter.id);
          const incVal = update.$inc?.sequence_value || update.$inc?.sequenceValue || 1;

          const updated = await prisma.counter.upsert({
            where: { id: counterId },
            create: { id: counterId, sequenceValue: incVal },
            update: { sequenceValue: { increment: incVal } },
          });

          return {
            _id: updated.id,
            id: updated.id,
            sequence_value: updated.sequenceValue,
            sequenceValue: updated.sequenceValue,
          };
        }

        const where = mongoFilterToPrismaWhere(filter, modelKey);
        const existing = await delegate.findFirst({ where });
        if (!existing) return null;

        const setFields = update.$set ? { ...update.$set } : {};
        const updated = await delegate.update({
          where: { id: existing.id },
          data: setFields,
        });
        return serializeDoc(updated);
      } catch (err) {
        console.error(`[PrismaAdapter ${collectionName}.findOneAndUpdate] error:`, err.message);
        return null;
      }
    },

    async findOneAndDelete(filter = {}, options = {}) {
      if (!delegate) return null;
      try {
        const where = mongoFilterToPrismaWhere(filter, modelKey);
        let orderBy = undefined;
        if (options.sort) {
          orderBy = [];
          for (const [k, v] of Object.entries(options.sort)) {
            const field = k === "sequence_value" ? "sequenceValue" : k === "_id" ? "id" : k;
            orderBy.push({ [field]: v === -1 ? "desc" : "asc" });
          }
        }
        const existing = await delegate.findFirst({ where, orderBy });
        if (!existing) return null;

        await delegate.delete({ where: { id: existing.id } });
        return serializeDoc(existing);
      } catch (err) {
        console.error(`[PrismaAdapter ${collectionName}.findOneAndDelete] error:`, err.message);
        return null;
      }
    },

    aggregate(pipeline = []) {
      const executePipeline = async () => {
        if (!delegate) return [];
        try {
          // If the first stage is $match, use it to query Prisma directly for efficiency
          let initialWhere = {};
          let remainingPipeline = [...pipeline];
          if (remainingPipeline.length > 0 && remainingPipeline[0].$match) {
            const firstMatch = remainingPipeline.shift().$match;
            initialWhere = mongoFilterToPrismaWhere(firstMatch, modelKey);
          }

          let records = await delegate.findMany({ where: initialWhere });
          let docs = serializeList(records);

          // Process remaining stages in pipeline
          for (const stage of remainingPipeline) {
            if (stage.$match) {
              docs = docs.filter((doc) => matchesFilter(doc, stage.$match));
            } else if (stage.$unwind) {
              const field =
                typeof stage.$unwind === "string"
                  ? stage.$unwind.replace(/^\$/, "")
                  : stage.$unwind.path.replace(/^\$/, "");
              const newDocs = [];
              for (const doc of docs) {
                const arr = doc[field];
                if (Array.isArray(arr) && arr.length > 0) {
                  for (const item of arr) {
                    newDocs.push({ ...doc, [field]: item });
                  }
                } else if (!stage.$unwind.preserveNullAndEmptyArrays) {
                  // drop
                } else {
                  newDocs.push({ ...doc, [field]: null });
                }
              }
              docs = newDocs;
            } else if (stage.$group) {
              const groups = new Map();
              const groupSpec = stage.$group;
              const idSpec = groupSpec._id;

              const resolveVal = (doc, spec) => {
                if (spec === null || spec === undefined) return null;
                if (typeof spec === "string" && spec.startsWith("$")) {
                  const key = spec.slice(1);
                  return key.split(".").reduce((acc, part) => (acc ? acc[part] : undefined), doc);
                }
                if (typeof spec === "object" && spec.$ifNull) {
                  const [fieldSpec, fallback] = spec.$ifNull;
                  const v = resolveVal(doc, fieldSpec);
                  return v !== null && v !== undefined && v !== "" ? v : fallback;
                }
                return spec;
              };

              for (const doc of docs) {
                let key;
                let keyVal;
                if (idSpec === null) {
                  key = "__null__";
                  keyVal = null;
                } else if (typeof idSpec === "object" && !idSpec.$ifNull) {
                  keyVal = {};
                  for (const [k, v] of Object.entries(idSpec)) {
                    keyVal[k] = resolveVal(doc, v);
                  }
                  key = JSON.stringify(keyVal);
                } else {
                  keyVal = resolveVal(doc, idSpec);
                  key = String(keyVal);
                }

                if (!groups.has(key)) {
                  groups.set(key, { _id: keyVal, count: 0, docs: [], accumulators: {} });
                }
                const g = groups.get(key);
                g.count++;
                g.docs.push(doc);

                for (const [accField, accExpr] of Object.entries(groupSpec)) {
                  if (accField === "_id") continue;
                  if (accExpr && accExpr.$sum !== undefined) {
                    let val = 0;
                    if (typeof accExpr.$sum === "number") {
                      val = accExpr.$sum;
                    } else if (typeof accExpr.$sum === "string" && accExpr.$sum.startsWith("$")) {
                      val = parseFloat(resolveVal(doc, accExpr.$sum)) || 0;
                    }
                    g.accumulators[accField] = (g.accumulators[accField] || 0) + val;
                  } else if (accExpr && accExpr.$push !== undefined) {
                    if (accExpr.$push === "$$ROOT") {
                      (g.accumulators[accField] = g.accumulators[accField] || []).push(doc);
                    } else {
                      (g.accumulators[accField] = g.accumulators[accField] || []).push(
                        resolveVal(doc, accExpr.$push)
                      );
                    }
                  }
                }
              }

              docs = Array.from(groups.values()).map((g) => {
                const out = { _id: g._id };
                for (const [k, v] of Object.entries(g.accumulators)) {
                  out[k] = v;
                }
                if (groupSpec.count && !out.count) {
                  out.count = g.count;
                }
                if (groupSpec.docs && !out.docs) {
                  out.docs = g.docs;
                }
                return out;
              });
            } else if (stage.$facet) {
              const facetResult = {};
              for (const [facetKey, subPipeline] of Object.entries(stage.$facet)) {
                let subDocs = [...docs];
                for (const subStage of subPipeline) {
                  if (subStage.$count) {
                    subDocs = [{ [subStage.$count]: subDocs.length }];
                  } else if (subStage.$skip !== undefined) {
                    subDocs = subDocs.slice(subStage.$skip);
                  } else if (subStage.$limit !== undefined) {
                    subDocs = subDocs.slice(0, subStage.$limit);
                  }
                }
                facetResult[facetKey] = subDocs;
              }
              docs = [facetResult];
            } else if (stage.$sort) {
              const sortFields = Object.entries(stage.$sort);
              docs.sort((a, b) => {
                for (const [f, dir] of sortFields) {
                  const valA = a[f] ?? 0;
                  const valB = b[f] ?? 0;
                  if (valA < valB) return dir === 1 ? -1 : 1;
                  if (valA > valB) return dir === 1 ? 1 : -1;
                }
                return 0;
              });
            } else if (stage.$skip !== undefined) {
              docs = docs.slice(stage.$skip);
            } else if (stage.$limit !== undefined) {
              docs = docs.slice(0, stage.$limit);
            }
          }

          return docs;
        } catch (err) {
          console.error(`[PrismaAdapter ${collectionName}.aggregate] error:`, err.message);
          return [];
        }
      };

      return {
        toArray: executePipeline,
        then(resolve, reject) {
          return executePipeline().then(resolve, reject);
        },
        catch(reject) {
          return executePipeline().catch(reject);
        },
      };
    },

    async createIndex() {
      // Indexes are managed via Prisma schema on PostgreSQL
      return "index_active";
    },
  };
}

// Database compatibility object
const database = {
  collection(name) {
    return createCollectionAdapter(name);
  },
};

// Registered collections matching config/db.js registry
const collections = {
  admissionCollection: createCollectionAdapter("admissions"),
  countersCollection: createCollectionAdapter("counters"),
  studentsCollection: createCollectionAdapter("students"),
  deletedIdsCollection: createCollectionAdapter("deleted_student_ids"),
  galleryCollection: createCollectionAdapter("gallery"),
  settingsCollection: createCollectionAdapter("settings"),
  fundsCollection: createCollectionAdapter("finance_funds"),
  feeStructuresCollection: createCollectionAdapter("fee_structures"),
  receiptsCollection: createCollectionAdapter("finance_receipts"),
  marksCollection: createCollectionAdapter("marks"),
  examsCollection: createCollectionAdapter("exams"),
  feesCollection: createCollectionAdapter("fees"),
  routinesCollection: createCollectionAdapter("routine"),
  seatPlansCollection: createCollectionAdapter("seat_plan"),
  financeIncomesCollection: createCollectionAdapter("finance_incomes"),
  financeExpensesCollection: createCollectionAdapter("finance_expenses"),
  financeCategoriesCollection: createCollectionAdapter("finance_categories"),
  teachersCollection: createCollectionAdapter("teachers"),
  usersCollection: createCollectionAdapter("user"),
  accountsCollection: createCollectionAdapter("account"),
  verificationTokensCollection: createCollectionAdapter("verification_tokens"),
  syllabusCollection: createCollectionAdapter("syllabus"),
  studentAttendanceCollection: createCollectionAdapter("students_attendance"),
  staffCollection: createCollectionAdapter("staff"),
  staffAttendanceCollection: createCollectionAdapter("staffattendance"),
  teacherAttendanceCollection: createCollectionAdapter("teacherattendance"),
  parentFeedbacksCollection: createCollectionAdapter("parent_feedbacks"),
};

async function connectDB() {
  console.log("Neon PostgreSQL-এর সাথে Prisma ORM সফলভাবে কানেক্টেড হয়েছে! 🚀");
  return { prisma, database, collections };
}

const getDatabase = () => database;
const getCollections = () => collections;

module.exports = {
  prisma,
  database,
  collections,
  connectDB,
  getDatabase,
  getCollections,
  createCollectionAdapter,
};
