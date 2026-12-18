import { redirect } from "next/navigation";
export default async function W({ params }: { params: Promise<{ clientId: string }> }) {
  redirect(`/w/${(await params).clientId}/overview`);
}
