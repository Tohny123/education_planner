import { Route, Routes } from "react-router";

import { Home } from "@/pages/Home";
import { NotFound } from "@/pages/NotFound";

// The single route table (Declarative mode only; see docs/structure.md).
export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
