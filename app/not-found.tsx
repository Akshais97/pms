import { NotFoundScene } from "@/components/not-found/NotFoundScene";
import { optionalUser } from "@/lib/server/auth";

export const metadata = { title: "Page not found" };

export default async function NotFound() {
  const user = await optionalUser().catch(() => null);
  return <main className="main">
    <NotFoundScene home={user ? { href: "/select", label: "Back to Overview" } : { href: "/", label: "Back to Sakha Pulse" }} />
  </main>;
}
