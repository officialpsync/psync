import { redirect } from "next/navigation"
import { memberPlansHref } from "../../../components/planRoutes"

export default async function MemberPlansPage({ params }: { params: Promise<{ memberId: string }> }) {
  const { memberId } = await params
  redirect(memberPlansHref("workouts", memberId))
}
