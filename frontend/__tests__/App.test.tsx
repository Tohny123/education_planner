import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";

import { App } from "@/App";

// Vitest globals are off, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

describe("App", () => {
  it("renders the home heading at the root path", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Education Planner" }),
    ).toBeTruthy();
  });
});
