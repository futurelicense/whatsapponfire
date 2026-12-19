import { DataTable } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { admin } from "@/lib/api";
import { APPLICATION_STATUSES } from "@/lib/domain";
import { count, date, money } from "@/lib/format";
import { useStore } from "@/lib/store";
import { Panel, StatusSelect } from "./shared";

export function Reposters() {
  const { run } = useUi();
  const reposters = useStore((s) => s.reposters);
  const reposts = useStore((s) => s.reposts);
  return (
    <Panel title="Reposters" sub="Approved creators and influencers who share brand campaigns. Rejecting stops them joining new ones.">
      <DataTable head={["Name", "Posts on", "Reach", "Enrolled", "Approved reposts", "Earned", "Status"]} empty="Nobody has enrolled yet." rows={reposters.map((r) => {
        const mine = reposts.filter((x) => x.userId === r.userId);
        return {
          key: r.userId,
          cells: [r.name, r.channels, count(r.audience), date(r.createdAt), mine.filter((x) => x.status === "Approved").length, money(mine.reduce((a, x) => a + x.net, 0)),
            <StatusSelect label={`Status of ${r.name}`} options={APPLICATION_STATUSES} value={r.status} onChange={(v) => void run(() => admin.setReposterStatus(r.userId, v), "Status updated")} />],
        };
      })} />
    </Panel>
  );
}
