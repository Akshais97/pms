import type { Metadata } from "next";
import { Commercial } from "@/components/agency/Commercial";
export const metadata: Metadata = { title: "Commercial" };
export default function Page() {
  return <Commercial />;
}
