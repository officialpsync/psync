"use client";

import { useEffect, useState, useMemo } from "react";
import { emptyShift, shiftTime, type Shift } from "@/lib/staffAttendance";
import { useStaffAttendance } from "../../components/useStaffAttendance";
import { StaffPins } from "./StaffPins";
import Link from "next/link";
import {
  ChevronRight, Calendar, UserCheck, Clock, CheckCircle2,
  XCircle, Search, Download, Plus,
  LogIn, LogOut, Users
} from "lucide-react";
import { createClient } from "@/lib/supabase";
import { useRole, type StaffRole } from "../../components/useRole";
import { Avatar, Skeleton, useToast } from "../../components/ui";
import { DesignStyles } from "../../components/DesignSystem";

const supabase = createClient();

type StaffMember = {
  id: string;
  name: string;
  role: StaffRole;
  phone: string | null;
  email: string | null;
  is_active: boolean;
};

type LegacyRecord = Pick<Shift, "staffId" | "date" | "status" | "clockIn" | "clockOut">;

export default function StaffAttendancePage() {
  const roleData = useRole();
  const { toast, show } = useToast();
  const org = ["owner", "manager"].includes(roleData.staff_role) ? roleData.org_id : "";
  const [day, setDay] = useState("");
  const shifts = useStaffAttendance(org, day);
  const selectedDate = shifts.date;
  const [roster, setRoster] = useState<{ org: string; staff: StaffMember[] }>();
  const staffList = useMemo(() => roster?.org === org ? roster.staff : [], [roster, org]);
  const [rosterError, setRosterError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [legacy, setLegacy] = useState<LegacyRecord[]>([]);
  const loading = (!rosterError && roster?.org !== org) || !shifts.rows;
  const attendanceRecords = useMemo(() => staffList.map(s => {
    const shift = shifts.rows?.find(r => r.staffId === s.id) ?? emptyShift(s.id, selectedDate);
    return { ...shift, staffName: s.name, role: s.role };
  }), [staffList, shifts.rows, selectedDate]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [roleFilter, setRoleFilter] = useState<string>("all");

  // Clock in/out dialog state
  const [clockModalStaff, setClockModalStaff] = useState<StaffMember | null>(null);
  const [clockTime, setClockTime] = useState("");
  const [clockType, setClockType] = useState<"in" | "out">("in");

  useEffect(() => {
    if (!org) return;
    const controller = new AbortController();
    async function load() {
      const { data, error } = await supabase.from("staff")
        .select("id, name, role, phone, email, is_active").eq("org_id", org)
        .order("name").abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      setRosterError(!!error);
      if (data) setRoster({ org, staff: data });
    }
    void load();
    window.addEventListener("focus", load);
    return () => { controller.abort(); window.removeEventListener("focus", load); };
  }, [org]);

  useEffect(() => {
    if (!org || !selectedDate) return;
    const key = `psync_staff_att_${org}_${selectedDate}`;
    function readLocal() {
      try {
        const old = JSON.parse(localStorage.getItem(key) || "[]");
        setLegacy(Array.isArray(old) ? old.filter(r => r?.date === selectedDate && r.status !== "not_clocked_in") : []);
      } catch { setLegacy([]); }
    }
    readLocal();
  }, [org, selectedDate]);
  const unsynced = legacy.filter(old => old.date === selectedDate && attendanceRecords.some(r =>
    r.staffId === old.staffId && !r.version));

  function handleClockAction(staff: StaffMember, type: "in" | "out") {
    setClockTime(new Date().toTimeString().slice(0, 5));
    setClockModalStaff(staff);
    setClockType(type);
  }

  async function save(staffId: string, action: string, time?: string | null, clockOut?: string | null) {
    const row = attendanceRecords.find(r => r.staffId === staffId);
    if (!row || !shifts.rows || shifts.error) throw new Error("Staff record has changed. Refresh and retry.");
    const res = await fetch("/api/staff/attendance", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ date: selectedDate, staffId, action, time, version: row.version, clockOut }),
    });
    if (!res.ok) throw new Error((await res.json()).error || "Couldn’t save attendance.");
  }

  async function update(action: "in" | "out" | "absent" | "import", staffId?: string) {
    if (saving || !shifts.rows || shifts.error) return;
    setSaving(true);
    try {
      if (action === "import") {
        for (const old of unsynced) {
          if (old.status === "absent") await save(old.staffId, "absent");
          else if (shiftTime(old.clockIn) && (!old.clockOut || shiftTime(old.clockOut))) {
            await save(old.staffId, "in", old.clockIn, old.clockOut);
          } else throw new Error("A saved shift has an invalid time. Enter it manually.");
        }
      } else if (staffId) await save(staffId, action, clockTime);
      setClockModalStaff(null);
      show("Staff attendance saved");
    } catch (err) {
      show(err instanceof Error ? err.message : "Couldn’t save attendance.", "error");
    } finally {
      setSaving(false);
      shifts.refresh();
    }
  }

  // Export to CSV
  const handleExport = () => {
    const headers = ["Staff Name", "Role", "Date", "Clock In", "Clock Out", "Status"];
    const rows = attendanceRecords.map((r) => [
      `"${r.staffName}"`,
      `"${r.role}"`,
      `"${r.date}"`,
      `"${r.clockIn || "--"}"`,
      `"${r.clockOut || "--"}"`,
      `"${r.status.replace(/_/g, " ")}"`,
    ]);
    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((e) => e.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `Staff_Attendance_${selectedDate}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    show("Staff attendance exported to CSV", "success");
  };

  // True DB metrics
  const totalStaff = staffList.length;
  const onDutyCount = attendanceRecords.filter((r) => r.status === "on_duty").length;
  const completedCount = attendanceRecords.filter((r) => r.status === "present").length;
  const absentCount = attendanceRecords.filter((r) => r.status === "absent").length;

  // Filtered list
  const filteredRecords = useMemo(() => {
    return attendanceRecords.filter((r) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (roleFilter !== "all" && r.role !== roleFilter) return false;
      if (search) {
        const q = search.toLowerCase();
        if (!r.staffName.toLowerCase().includes(q) && !r.role.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [attendanceRecords, statusFilter, roleFilter, search]);

  return (
    <div className="ps-page sa-page">
      <DesignStyles />
      {toast}
      <style>{SA_CSS}</style>

      {/* Header */}
      <header className="sa-head">
        <div>
          <div className="sa-breadcrumb">
            <Link href="/dashboard">Dashboard</Link>
            <ChevronRight size={13} />
            <Link href="/dashboard/staff">Staff</Link>
            <ChevronRight size={13} />
            <span>Attendance</span>
          </div>
          <h1>Staff Attendance</h1>
          <p>Track clock-ins, clock-outs and absences across your gym’s devices.</p>
        </div>

        <div className="sa-head-actions">
          <label className="sa-date-picker">
            <Calendar size={15} />
            <input
              type="date"
              value={selectedDate}
              disabled={saving}
              onChange={e => { setDay(e.target.value === shifts.today ? "" : e.target.value); setClockModalStaff(null); }}
              max={shifts.today || undefined}
            />
          </label>
          <button
            type="button"
            className="ps-btn ps-btn--secondary ps-btn--sm"
            onClick={handleExport}
            disabled={loading || shifts.error || attendanceRecords.length === 0}
          >
            <Download size={14} />
            <span>Export CSV</span>
          </button>
        </div>
      </header>

      {/* KPI Cards (True counts from database) */}
      <div className="sa-kpis">
        <div className="sa-kpi">
          <div className="sa-kpi-icon" style={{ background: "var(--accent-dim)", color: "var(--accent)" }}>
            <Users size={18} />
          </div>
          <div>
            <div className="sa-kpi-label">Total Staff</div>
            <div className="sa-kpi-val">{totalStaff}</div>
          </div>
        </div>
        <div className="sa-kpi">
          <div className="sa-kpi-icon" style={{ background: "var(--green-dim)", color: "var(--green)" }}>
            <UserCheck size={18} />
          </div>
          <div>
            <div className="sa-kpi-label">{selectedDate === shifts.today ? "On Duty Now" : "Open Shifts"}</div>
            <div className="sa-kpi-val">{onDutyCount}</div>
          </div>
        </div>
        <div className="sa-kpi">
          <div className="sa-kpi-icon" style={{ background: "var(--fill)", color: "var(--text-secondary)" }}>
            <Clock size={18} />
          </div>
          <div>
            <div className="sa-kpi-label">Completed Shifts</div>
            <div className="sa-kpi-val">{completedCount}</div>
          </div>
        </div>
        <div className="sa-kpi">
          <div className="sa-kpi-icon" style={{ background: "var(--red-dim)", color: "var(--red)" }}>
            <XCircle size={18} />
          </div>
          <div>
            <div className="sa-kpi-label">Marked Absent</div>
            <div className="sa-kpi-val">{absentCount}</div>
          </div>
        </div>
      </div>

      {org && <StaffPins key={org} staff={staffList} changed={shifts.refresh} />}
      {(shifts.error || rosterError) && <p role="alert">Couldn’t refresh staff attendance.
        <button className="sa-link-btn" onClick={() => window.dispatchEvent(new Event("focus"))}>Retry</button>
      </p>}
      {!loading && !!unsynced.length && <p role="status">
        {unsynced.length} attendance records are saved only on this browser for this date.{" "}
        <button className="ps-btn ps-btn--secondary ps-btn--sm" disabled={saving || shifts.error}
          onClick={() => update("import")}>Import saved records</button>
      </p>}

      {/* Toolbar */}
      <div className="sa-toolbar">
        <div className="sa-search">
          <Search size={15} />
          <input
            type="search"
            placeholder="Search staff by name or role..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="sa-filters">
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">All Statuses</option>
            <option value="on_duty">On Duty</option>
            <option value="present">Completed</option>
            <option value="not_clocked_in">Not Clocked In</option>
            <option value="absent">Absent</option>
          </select>

          <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
            <option value="all">All Roles</option>
            <option value="trainer">Trainers</option>
            <option value="manager">Managers</option>
            <option value="dietitian">Dietitians</option>
            <option value="receptionist">Receptionists</option>
            <option value="accounts">Accounts</option>
          </select>
        </div>
      </div>

      {/* Attendance Table */}
      <div className="sa-card">
        <div className="sa-table-head">
          <div>Staff Member</div>
          <div>Clock In</div>
          <div>Clock Out</div>
          <div>Status</div>
          <div style={{ textAlign: "right" }}>Actions</div>
        </div>

        {loading ? (
          <div style={{ padding: 24 }}>
            <Skeleton w="100%" h={120} />
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="sa-empty">
            <UserCheck size={36} strokeWidth={1.5} color="var(--text-tertiary)" />
            <p>
              {staffList.length === 0
                ? "No staff members registered in database yet."
                : "No matching staff attendance records for this filter."}
            </p>
            {staffList.length === 0 && (
              <Link href="/dashboard/staff" className="ps-btn ps-btn--primary ps-btn--sm" style={{ marginTop: 10 }}>
                <Plus size={14} /> Add Staff Member
              </Link>
            )}
          </div>
        ) : (
          filteredRecords.map((r) => {
            const staffObj = staffList.find((s) => s.id === r.staffId) || {
              id: r.staffId,
              name: r.staffName,
              role: r.role,
              phone: null,
              email: null,
              is_active: true,
            };

            return (
              <div key={r.staffId} className="sa-row">
                <div className="sa-who">
                  <Avatar name={r.staffName} size={36} />
                  <div>
                    <div className="sa-name">{r.staffName}</div>
                    <div className="sa-role-badge">{r.role.replace(/_/g, " ")}{r.biometric ? " · Biometric" : ""}</div>
                  </div>
                </div>

                <div className="sa-time">
                  {r.clockIn ? (
                    <span className="sa-time-in">
                      <LogIn size={13} /> {r.clockIn}
                    </span>
                  ) : (
                    <span className="sa-time-none">--:--</span>
                  )}
                </div>

                <div className="sa-time">
                  {r.clockOut ? (
                    <span className="sa-time-out">
                      <LogOut size={13} /> {r.clockOut}
                    </span>
                  ) : (
                    <span className="sa-time-none">--:--</span>
                  )}
                </div>

                <div>
                  {r.status === "on_duty" && (
                    <span className="sa-status sa-status--duty">
                      <span className="sa-dot" /> {selectedDate === shifts.today ? "On Duty" : "No clock out"}
                    </span>
                  )}
                  {r.status === "present" && (
                    <span className="sa-status sa-status--present">
                      <CheckCircle2 size={12} /> Shift Ended
                    </span>
                  )}
                  {r.status === "absent" && (
                    <span className="sa-status sa-status--absent">
                      <XCircle size={12} /> Absent
                    </span>
                  )}
                  {r.status === "not_clocked_in" && (
                    <span className="sa-status sa-status--none">
                      Not Clocked In
                    </span>
                  )}
                </div>

                <div className="sa-actions">
                  {r.status === "on_duty" ? (
                    <button
                      type="button"
                      className="ps-btn ps-btn--sm ps-btn--secondary"
                      disabled={saving || shifts.error}
                      onClick={() => handleClockAction(staffObj, "out")}
                    >
                      <LogOut size={13} />
                      <span>Clock Out</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="ps-btn ps-btn--sm ps-btn--primary"
                      disabled={!staffObj.is_active || saving || shifts.error}
                      onClick={() => handleClockAction(staffObj, "in")}
                    >
                      <LogIn size={13} />
                      <span>Clock In</span>
                    </button>
                  )}

                  {r.status !== "absent" && (
                    <button
                      type="button"
                      className="sa-link-btn"
                      disabled={saving || shifts.error}
                      onClick={() => {
                        if (!r.clockIn || window.confirm(`Replace ${r.staffName}’s recorded shift with an absence?`)) update("absent", r.staffId);
                      }}
                      title="Mark as absent"
                    >
                      Absent
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Clock in/out Modal */}
      {clockModalStaff && (
        <div className="sa-modal-backdrop" onClick={() => setClockModalStaff(null)}>
          <div className="sa-modal" onClick={(e) => e.stopPropagation()}>
            <div className="sa-modal-title">
              {clockType === "in" ? "Clock In Staff" : "Clock Out Staff"}
            </div>
            <p className="sa-modal-sub">
              Recording {clockType === "in" ? "arrival / duty start" : "departure / duty end"} for{" "}
              <strong>{clockModalStaff.name}</strong> on {selectedDate}.
            </p>

            <div style={{ marginTop: 14 }}>
              <label style={{ fontSize: 13, fontWeight: 600, display: "block", marginBottom: 6 }}>
                Time Stamp
              </label>
              <input
                type="time"
                className="ps-input"
                value={clockTime}
                onChange={(e) => setClockTime(e.target.value)}
                aria-label="Shift time"
              />
            </div>

            <div className="sa-modal-actions">
              <button
                type="button"
                className="ps-btn ps-btn--secondary"
                onClick={() => setClockModalStaff(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="ps-btn ps-btn--primary"
                disabled={!clockTime || saving || shifts.error}
                onClick={() => update(clockType, clockModalStaff.id)}
              >
                Confirm {clockType === "in" ? "Clock In" : "Clock Out"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const SA_CSS = `
.sa-page { max-width: 1200px; margin: 0 auto; padding: 20px 24px 60px; font-family: var(--font-sans, inherit); }
.sa-breadcrumb { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--text-tertiary); margin-bottom: 8px; }
.sa-breadcrumb a { color: inherit; text-decoration: none; }
.sa-breadcrumb a:hover { color: var(--text-primary); }
.sa-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 22px; flex-wrap: wrap; }
.sa-head h1 { font-size: 26px; font-weight: 750; margin: 0 0 4px; letter-spacing: -0.02em; }
.sa-head p { margin: 0; font-size: 13.5px; color: var(--text-tertiary); }
.sa-head-actions { display: flex; align-items: center; gap: 10px; }

.sa-date-picker { display: inline-flex; align-items: center; gap: 8px; height: 36px; padding: 0 12px; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; font-size: 13px; font-weight: 600; color: var(--text-secondary); cursor: pointer; }
.sa-date-picker input { border: none; background: transparent !important; box-shadow: none !important; font: inherit; font-size: 13px; font-weight: 600; color: inherit; outline: none; cursor: pointer; }

.sa-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; margin-bottom: 20px; }
.sa-kpi { display: flex; align-items: center; gap: 14px; padding: 16px; background: var(--surface); border: 1px solid var(--border); border-radius: 16px; box-shadow: var(--shadow-card); }
.sa-kpi-icon { width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center; flex-shrink: 0; }
.sa-kpi-label { font-size: 12px; font-weight: 600; color: var(--text-tertiary); text-transform: uppercase; letter-spacing: 0.03em; }
.sa-kpi-val { font-size: 24px; font-weight: 800; color: var(--text-primary); margin-top: 2px; }

.sa-toolbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 16px; flex-wrap: wrap; }
.sa-search { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 240px; height: 40px; padding: 0 14px; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; color: var(--text-tertiary); }
.sa-search input { border: none; background: transparent !important; box-shadow: none !important; width: 100%; outline: none; font-size: 13.5px; color: var(--text-primary); }
.sa-filters { display: flex; gap: 10px; }
.sa-filters select { height: 40px; padding: 0 14px; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; font-size: 13px; font-weight: 550; color: var(--text-secondary); outline: none; cursor: pointer; }

.sa-card { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; overflow: hidden; box-shadow: var(--shadow-card); }
.sa-table-head { display: grid; grid-template-columns: minmax(220px, 1.8fr) 140px 140px 140px 180px; align-items: center; gap: 14px; padding: 12px 18px; background: var(--surface-2); font-size: 11.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-tertiary); border-bottom: 1px solid var(--border); }
.sa-row { display: grid; grid-template-columns: minmax(220px, 1.8fr) 140px 140px 140px 180px; align-items: center; gap: 14px; padding: 14px 18px; border-bottom: 1px solid var(--border); font-size: 13.5px; }
.sa-row:last-child { border-bottom: none; }
.sa-row:hover { background: var(--fill); }

.sa-who { display: flex; align-items: center; gap: 12px; }
.sa-name { font-weight: 650; color: var(--text-primary); }
.sa-role-badge { display: inline-block; font-size: 11px; font-weight: 600; text-transform: capitalize; color: var(--text-tertiary); }

.sa-time-in { display: inline-flex; align-items: center; gap: 5px; color: var(--green); font-weight: 600; font-size: 12.5px; }
.sa-time-out { display: inline-flex; align-items: center; gap: 5px; color: var(--accent); font-weight: 600; font-size: 12.5px; }
.sa-time-none { color: var(--text-tertiary); }

.sa-status { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 20px; font-size: 11.5px; font-weight: 700; }
.sa-status--duty { background: var(--green-dim); color: var(--green); }
.sa-status--present { background: var(--fill-2); color: var(--text-secondary); }
.sa-status--absent { background: var(--red-dim); color: var(--red); }
.sa-status--none { background: var(--surface-2); color: var(--text-secondary); border: 1px dashed var(--border-mid); }
.sa-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--green-fill); animation: sa-pulse 1.8s infinite; }
@keyframes sa-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.4; transform: scale(1.2); } }

.sa-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.sa-link-btn { border: none; background: transparent; font-size: 12px; font-weight: 600; color: var(--text-tertiary); cursor: pointer; padding: 4px 6px; border-radius: 6px; }
.sa-link-btn:hover { color: var(--red); background: var(--red-dim); }

.sa-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 48px 20px; color: var(--text-tertiary); }

.sa-modal-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,0.52); display: grid; place-items: center; z-index: 100; backdrop-filter: blur(4px); }
.sa-modal { background: var(--surface); color: var(--text-primary); border: 1px solid var(--border); width: 90%; max-width: 420px; border-radius: 20px; padding: 24px; box-shadow: var(--shadow-lg); }
.sa-modal-title { font-size: 18px; font-weight: 750; margin-bottom: 4px; }
.sa-modal-sub { font-size: 13px; color: var(--text-tertiary); margin: 0; }
.sa-modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }

@media (max-width: 900px) {
  .sa-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .sa-kpi { padding: 12px; gap: 8px; }
  .sa-kpi-icon { width: 28px; height: 28px; }
  .sa-kpi-label { font-size: 10px; }
  .sa-kpi-val { font-size: 20px; }
  .sa-table-head { display: none; }
  .sa-row { grid-template-columns: repeat(2, minmax(0,1fr)); gap: 10px; }
  .sa-who, .sa-actions { grid-column: 1 / -1; }
  .sa-actions { justify-content: flex-start; }
  .sa-filters, .sa-head-actions { flex-wrap: wrap; }
  .sa-filters select { max-width: 100%; }
}
`;
