import { SetPassword } from "@/components/SetPassword";

export const metadata = { title: "Set your password" };

export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return <SetPassword token={typeof token === "string" ? token : null} />;
}
