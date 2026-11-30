import { redirect } from "next/navigation"
import { memberPlansHref } from "../../components/planRoutes"

export default async function NewDietPlanPage({ searchParams }: { searchParams: Promise<{ member_id?: string }> }) {
  const { member_id } = await searchParams
  redirect(memberPlansHref("diet", member_id, true))
}
