import { NextResponse } from "next/server";
import { supabaseEncodings } from "@/lib/supabase";
import { withBrowserOutagePage } from "@/lib/api/browser-outage";
import { parseModuleId } from "@/lib/axiom/rule-id";

const MAX_PATH_LENGTH = 240;

/** The exact published module, independent of the selected rule's law citation. */
async function handleGet(request: Request) {
  const root = new URL(request.url).searchParams.get("root")?.split("#")[0] ?? "";
  const module = parseModuleId(root);
  if (!module || module.path.length > MAX_PATH_LENGTH) {
    return NextResponse.json({ error: "invalid_root" }, { status: 400 });
  }
  try {
    const { data, error } = await supabaseEncodings.from("rulespec_files")
      .select("file_path,raw_yaml")
      .eq("jurisdiction", module.jurisdiction)
      .eq("file_path", `${module.path}.yaml`)
      .limit(1)
      .abortSignal(AbortSignal.timeout(15_000));
    if (error) return NextResponse.json({ error: "encoding_unavailable" }, { status: 503 });
    const row = data?.[0];
    if (!row?.raw_yaml) return NextResponse.json({ error: "encoding_not_found" }, { status: 404 });
    return NextResponse.json({ root, filePath: row.file_path, content: row.raw_yaml }, {
      headers: { "cache-control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "encoding_unavailable" }, { status: 503 });
  }
}

/** A browser opening this address on a failure gets the unavailable screen. */
export const GET = withBrowserOutagePage(handleGet);
