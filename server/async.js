// Express 4 does not catch rejected promises from async handlers: an uncaught throw would crash the process.
// Every async handler goes through this, so errors reach the error middleware instead.
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
