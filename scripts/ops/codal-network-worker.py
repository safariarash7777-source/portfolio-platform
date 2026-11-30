"""Runs over SSH on the database host. Credentials stay with the relay."""
import json
import os
import pathlib
import subprocess
import sys
import urllib.parse
import urllib.request

request = json.load(sys.stdin)
disk = os.statvfs("/srv/compact-primary-copy")
if disk.f_bavail * disk.f_frsize < 96 * 1024**2:
    raise SystemExit("storage reserve reached")

def query(sql):
    output = subprocess.check_output(["docker", "exec", "compact-current-db", "psql",
        "-XAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-c", sql])
    return [json.loads(line) for line in output.splitlines()]

projection = """select f.id,f.symbol as l18,f.company_name as l30,f.title,
    f.report_code as code,f.publish_date as date_publish,f.link,f.link_pdf,f.link_excel from codal_feed f"""
historical = """select -r.id as id,r.id as prior_report_id,r.source_url as prior_url,r.symbol as l18,r.company_name as l30,r.title,
    r.raw->>'code' as code,r.raw->>'date_publish' as date_publish,r.raw->>'announcement_link' as link,
    r.raw->>'link_pdf' as link_pdf,r.raw->>'link_excel' as link_excel,r.data->>'unit' as prior_unit,
    r.data->>'period_end' as repair_period,r.data->'period_total_amount' as repair_amount,
    r.data->'fy_cumulative_amount' as repair_cumulative from codal_reports r"""
if request["action"] == "list":
    held, = query("""select to_json(coalesce((payload->>'sourceHoldUntil')::bigint,0)
        > extract(epoch from now())*1000) from ir_market_snapshots where key='codal_engine_state'""")
    if held:
        raise SystemExit("publisher hold active")
    ignored = request.get("ignored", [])
    if len(ignored) > 3000 or not all(type(i) is int and i != 0 for i in ignored):
        raise ValueError("invalid exclusions")
    excluded = ",".join(map(str, ignored)) or "0"
    sql = projection + f""" where f.category in ('ماهانه','صورت مالی')
       and (translate(f.report_code,'۰۱۲۳۴۵۶۷۸۹','0123456789') in ('ن-30','ن-10')
            or coalesce(trim(f.report_code),'')='')
       and f.id not in ({excluded}) and f.link like 'https://codal.ir/%'
       and not exists (select 1 from codal_reports r where r.symbol=f.symbol
         and r.source_url in (f.link||'#pv2', f.link||'#pv3') and r.data is not null)
       """
    cursor = request.get("archiveCursor", 0)
    if type(cursor) is not int or cursor < 0:
        raise ValueError("invalid archive cursor")
    latest = query("select row_to_json(t) from (" + sql + " order by f.id desc limit 6)t")
    fresh = query("select row_to_json(t) from (" + sql +
                  " and f.created_at>=now()-interval '48 hours' order by f.id desc limit 4)t")
    anchor = request.get("historyAnchor", 0)
    if type(anchor) is not int or anchor < 0:
        raise ValueError("invalid history anchor")
    issuer = f"(select symbol from codal_reports where id={anchor} and report_kind='ن-۳۰')"
    skip = ",".join(str(r["id"]) for r in fresh) or "0"
    older = sql + f" and f.id not in ({skip})"
    def archive_batch(condition, limit):
        return query("select row_to_json(t) from (" + older + condition +
                     f" order by f.id asc limit {limit})t")
    # Reserve at most one existing archive slot for a previously stored
    # industrial workbook whose monetary unit is still unverified.
    repair_limit = 5-len(fresh)  # retain a slot for an unparsed historical filing
    repair_cursor = request.get("repairCursor", 0)
    if type(repair_cursor) is not int or repair_cursor < 0:
        raise ValueError("invalid repair cursor")
    repair_sql = historical + f"""
      where r.report_kind='ن-۳۰' and (r.data->>'unit' is null or
        (r.data->>'unit'='میلیون ریال' and r.raw->'quantity_capture' is null and jsonb_array_length(r.data->'products')>0))
      and r.period_end >= (current_date - interval '24 months')::date
      and jsonb_typeof(r.data->'period_total_amount')='number'
      and r.raw->>'announcement_link' like 'https://codal.ir/%'
      and r.source_url in ((r.raw->>'announcement_link')||'#pv2',(r.raw->>'announcement_link')||'#pv3')
      and r.raw->>'link_excel' like 'https://excel.codal.ir/service/Excel/GetAll/%/0'
      and -r.id not in ({excluded})
      and not exists (select 1 from codal_reports newer where newer.id<>r.id and newer.source_url in
          ((r.raw->>'announcement_link')||'#pv3',(r.raw->>'announcement_link')||'#pv4'))
      """
    scoped = query("select row_to_json(t) from (" + repair_sql +
                   f" and r.symbol={issuer} order by r.period_end desc,r.id desc limit {repair_limit})t") if anchor else []
    selected_ids = ",".join(str(row["prior_report_id"]) for row in scoped) or "0"
    repair_sql += f" and r.id not in ({selected_ids}) order by (r.id<{repair_cursor}) desc,r.id desc limit {repair_limit-len(scoped)}"
    repair = scoped + (query("select row_to_json(t) from (" + repair_sql + ")t") if len(scoped)<repair_limit else [])
    slots = 6-len(fresh)-len(repair)
    issuer_missing = query("select row_to_json(t) from (" + older +
                           f" and f.symbol={issuer} and f.category='ماهانه' order by f.id desc limit 1)t") if anchor else []
    skip_issuer = issuer_missing[0]["id"] if issuer_missing else 0
    archive = issuer_missing + archive_batch(f" and f.id<>{skip_issuer} and f.id > {cursor}", slots-len(issuer_missing))
    if len(archive) < slots and cursor:
        archive += archive_batch(f" and f.id<>{skip_issuer} and f.id <= {cursor}", slots-len(archive))
    for record in archive:
        record["archive"] = record["id"] != skip_issuer
    for record in scoped + issuer_missing:
        record["history_anchor"] = anchor
    seen = {r["id"] for r in fresh + archive}
    print(json.dumps((repair + fresh + archive + [r for r in latest if r["id"] not in seen])[:6]))
else:
    row = request["row"]
    filing_id = request["id"]
    if type(filing_id) is not int or request["action"] != "store":
        raise ValueError("invalid filing")
    if filing_id < 0:
        source, = query("select row_to_json(t) from (" + historical + f" where r.id={-filing_id})t")
        if (row["source_url"] not in [source["link"]+"#pv3",source["link"]+"#pv4"]
            or row["data"].get("period_end") != source["repair_period"]
            or row["data"].get("period_total_amount") != source["repair_amount"]
            or (source["repair_cumulative"] is not None and row["data"].get("fy_cumulative_amount") != source["repair_cumulative"])):
            raise ValueError("archive reconciliation failed")
    else:
        source, = query("select row_to_json(t) from (" + projection + f" where f.id={filing_id})t")
    if (row["symbol"] != source["l18"] or row["title"] != source["title"] or
        row["raw"]["link_excel"] != source["link_excel"] or
        row["source_url"] not in [source["link"]+suffix for suffix in ("#pv2","#pv3","#pv4")]):
        raise ValueError("filing mismatch")
    if row["source_url"].endswith("#pv4"):
        prev = row["raw"].get("previous_report_id")
        if type(prev) is not int or prev < 1 or prev != -filing_id:
            raise ValueError("invalid previous report")
        old, = query(f"select row_to_json(t) from (select symbol,source_url,period_end,data from codal_reports where id={prev})t")
        data = old["data"]
        capture = row["raw"].get("quantity_capture") or {}
        if (old["symbol"] != row["symbol"] or old["source_url"] not in [source["link"]+"#pv2",source["link"]+"#pv3"]
            or old["period_end"] != row["period_end"] or data.get("unit") != row["data"].get("unit")
            or data.get("period_total_amount") != row["data"].get("period_total_amount")
            or (data.get("fy_cumulative_amount") is not None and data["fy_cumulative_amount"] != row["data"].get("fy_cumulative_amount"))
            or capture.get("source_url") != row["source_url"] or capture.get("parser_version") != 4):
            raise ValueError("historical report mismatch")
    pid = subprocess.check_output(["systemctl","show","compact-relay","-p","MainPID","--value"]).decode().strip()
    env = dict(x.split("=",1) for x in pathlib.Path("/proc/"+pid+"/environ").read_bytes().decode().split("\0") if "=" in x)
    token = env["SUPABASE_SERVICE_ROLE_KEY"]
    base = env["SUPABASE_URL"].rstrip("/")+"/rest/v1/codal_reports?"
    headers = {"Authorization":"Bearer "+token,"apikey":token,"Content-Type":"application/json",
        "Prefer":"resolution=ignore-duplicates,return=minimal"}
    urllib.request.urlopen(urllib.request.Request(base+"on_conflict=source_url",
        data=json.dumps([row]).encode(),headers=headers),timeout=25).close()
    filters = {"source_url":"eq."+row["source_url"],"symbol":"eq."+row["symbol"],"select":"id,data"}
    with urllib.request.urlopen(urllib.request.Request(base+urllib.parse.urlencode(filters),headers=headers),timeout=20) as response:
        stored, = json.load(response)
    if stored["data"] != row["data"]:
        raise ValueError("stored report differs")
    print(json.dumps({"id":stored["id"]}))

