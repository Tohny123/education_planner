import { Link } from "react-router";

export function NotFound() {
  return (
    <main>
      <h1>Page not found</h1>
      <Link to="/">Go to home</Link>
    </main>
  );
}
