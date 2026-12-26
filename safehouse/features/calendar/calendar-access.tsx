import { useState } from "react";
import { CALENDAR_MANAGEMENT_CAPABILITY_ID as id, getInternalCapability,
  loadInternalCapabilities, saveInternalCapabilities } from "@/lib/internal-capability-storage";

export function CalendarAccess() {
  const [open, setOpen] = useState(false);
  const [config, setConfig] = useState(() => getInternalCapability(id));
  if (!config) return null;
  const enabled = config.enabled && config.mode !== "off";
  function toggle() {
    const all = loadInternalCapabilities();
    const current = all.find(item => item.id === id);
    if (!current) return;
    const next = { ...current, enabled: !enabled, mode: "auto" as const, updatedAt: Date.now(),
      calendarEntriesOnly: current.calendarEntriesOnly ?? !enabled };
    saveInternalCapabilities(all.map(item => item.id === id ? next : item));
    setConfig(next);
    setOpen(false);
  }
  return (
    <>
      <button type="button" className="sh-cal-pill px-3 py-2 text-sm text-blue-600" onClick={() => setOpen(true)}>
        AI 联动 · {enabled ? "已开" : "未开"}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 px-6" onClick={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="日历 AI 联动" onClick={e => e.stopPropagation()}
            className="w-full max-w-xs rounded-3xl border border-white/90 bg-white/90 backdrop-blur-xl p-5 text-slate-900 shadow-xl">
            <h3 className="font-semibold text-lg">日历 AI 联动</h3>
            <p className="my-4 text-sm leading-relaxed">开启后，角色可以管理自己的日程，在私聊和通话中直接给你的日历添加安排、写自己的心情。适用于所有角色，仍受各角色权限限制。日程不会设置系统闹钟。</p>
            {(config.calendarEntriesOnly === false || (enabled && config.calendarEntriesOnly == null)) &&
              <p className="mb-4 text-xs">原有联动还包含待办和用药打卡，开关将同时控制这些操作。</p>}
            <div className="flex gap-3 text-sm">
              <button type="button" className="flex-1 rounded-full py-3 bg-slate-200" onClick={() => setOpen(false)}>取消</button>
              <button type="button" className="flex-1 rounded-full py-3 text-white bg-blue-500" onClick={toggle}>
                {enabled ? "关闭联动" : "开启联动"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
