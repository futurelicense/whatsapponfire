import { Paperclip } from "lucide-react";
import type { Brief } from "@/lib/domain";
import { downloadBriefFile } from "@/lib/files";
import { useUi } from "./ui-provider";

/** The file a buyer attached to their brief, if any. */
export function BriefFile({ brief }: { brief: Brief }) {
  const { run, busy } = useUi();
  if (!brief.file) return null;
  const name = brief.fileName || "file";
  return <button type="button" className="textbtn filelink" disabled={busy} onClick={() => void run(() => downloadBriefFile(brief.file!, name))}><Paperclip size={15} /> {name}</button>;
}
