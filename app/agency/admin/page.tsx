import type { Metadata } from "next";
import { Admin } from "@/components/agency/Admin";
export const metadata: Metadata = { title: "Admin" };
export default function Page() {
  return <Admin />;
}
