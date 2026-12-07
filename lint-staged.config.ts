export default {
  "frontend/**/*.{ts,tsx,js,jsx}": [
    "npm --prefix frontend exec eslint -- --fix",
    "npm --prefix frontend exec prettier -- --write",
    "npm --prefix frontend audit --audit-level=high",
    () => "npm --prefix frontend run typecheck",
  ],
  "frontend/**/*.{json,css,md}": [
    "npm --prefix frontend exec prettier -- --write",
  ],
  "backend/**/*.{ts,js}": [
    "npm --prefix backend exec eslint -- --fix",
    "npm --prefix backend exec prettier -- --write",
    "npm --prefix ./backend audit --audit-level=high",
    () => "npm --prefix backend run typecheck",
  ],
  "backend/**/*.{json,md}": [
    "npm --prefix backend exec prettier -- --write",
  ],
};