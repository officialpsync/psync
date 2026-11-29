import { MemberPlanHistory } from "../../../components/MemberPlanHistory"

export default async function MemberPlansPage({ params }: { params: Promise<{ memberId: string }> }) {
  const { memberId } = await params
  return <MemberPlanHistory key={memberId} area="workouts" memberId={memberId} />
}
