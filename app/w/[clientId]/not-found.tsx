"use client";

import { useParams } from "next/navigation";
import { NotFoundScene } from "@/components/not-found/NotFoundScene";

export default function WorkspaceNotFound() {
  const { clientId } = useParams<{ clientId: string }>();
  return <NotFoundScene home={{ href: clientId ? `/w/${clientId}/overview` : "/select", label: "Back to Overview" }} />;
}
