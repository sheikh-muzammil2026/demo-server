/**
 * Prisma JSON & ID Compatibility Helpers
 * Ensures 100% backward compatibility with Next.js frontend expecting MongoDB _id
 */

/**
 * Recursively maps Prisma `id` to `_id` so frontend expecting `_id` continues to work.
 * Also preserves `id` so both `item.id` and `item._id` are accessible.
 */
function serializeDoc(doc) {
  if (doc === null || doc === undefined) return doc;
  if (Array.isArray(doc)) return doc.map(serializeDoc);
  if (doc instanceof Date) return doc;
  if (typeof doc !== "object") return doc;

  const result = {};
  for (const [key, value] of Object.entries(doc)) {
    if (value !== null && typeof value === "object" && !(value instanceof Date)) {
      result[key] = serializeDoc(value);
    } else {
      result[key] = value;
    }
  }

  if (result.id !== undefined) {
    result._id = String(result.id);
  } else if (result._id !== undefined) {
    result.id = String(result._id);
  }

  return result;
}

/**
 * Serializes an array of documents
 */
function serializeList(list) {
  if (!Array.isArray(list)) return [];
  return list.map(serializeDoc);
}

/**
 * Returns an ID filter supporting string IDs, CUIDs, or legacy Mongo ObjectIDs
 */
function getIdFilter(id) {
  if (!id) return {};
  const strId = String(id).trim();
  return { id: strId };
}

/**
 * Year sanitizer helper
 */
const sanitizeYear = (yearStr, fallback = "") => {
  const val = yearStr || fallback;
  return (val || "").split(/[-–/]/)[0].trim();
};

module.exports = {
  serializeDoc,
  serializeList,
  getIdFilter,
  sanitizeYear,
};
