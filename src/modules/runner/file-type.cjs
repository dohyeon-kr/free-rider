"use strict";

const path = require("node:path");

const TYPES = {
  ".json": "application/json",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".zip": "application/zip",
};
// What a file attached to a request is called, and how large it may be.
const MAX_REQUEST_FILE_BYTES = 25 * 1024 * 1024;
const requestFileType = (filename) => TYPES[path.extname(filename).toLowerCase()] || "application/octet-stream";

module.exports = { requestFileType, MAX_REQUEST_FILE_BYTES };
