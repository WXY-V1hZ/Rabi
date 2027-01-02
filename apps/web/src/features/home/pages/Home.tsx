import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return (
    <main>
      <h1>Rabi</h1>
      <Link to="/devices">管理设备</Link>
    </main>
  );
}
