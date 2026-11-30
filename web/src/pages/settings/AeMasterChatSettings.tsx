// Settings > General > Master chat (omnigent-ae, 2026-11-28): the morning brief time and the
// urgent notes switch, saved with the user's roles (`master_brief_at` and `master_alerts`, top
// level). Absent reads as 08:00 and on. The morning brief's "Change time" link opens this card
// through the hash `#master-chat`: the card scrolls into view and the time select takes focus.

import { QueryClientContext } from "@tanstack/react-query";
import { BellIcon, ClockIcon, Layers2Icon } from "lucide-react";
import { useContext, useEffect, useId, useRef, useState } from "react";
import { AeHint } from "@/components/AeHint";
import { SettingsGroup } from "@/components/SettingsGroup";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { showToast } from "@/components/ui/toast";
import { useAeRoles, useAeRolesSave } from "@/hooks/useAeRoles";
import { aeRolesDoc } from "@/lib/aeRoles";
import { AE_SETTING_HINTS } from "@/lib/aeSettingHints";

const CONFLICT = "Your settings changed on another device, so they were reloaded.";
const DEFAULT_BRIEF_AT = "08:00";
const HASH = "#master-chat";

/** Every quarter hour from 05:00 to 21:45, the window the server accepts. */
const BRIEF_TIMES: string[] = Array.from({ length: (22 - 5) * 4 }, (_, i) => {
  const minutes = 5 * 60 + i * 15;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
});

function useMasterSave() {
  const roles = useAeRoles();
  const save = useAeRolesSave();
  const [saving, setSaving] = useState(false);
  const state = roles.data;
  const write = async (patch: {
    master_brief_at?: string;
    master_alerts?: boolean;
    master_cards_per_call?: 1 | null;
  }) => {
    if (!state || saving) return;
    setSaving(true);
    try {
      const result = await save(aeRolesDoc({ ...state, ...patch }));
      if (!result.ok) showToast(CONFLICT);
    } catch (error) {
      showToast(`Could not save: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSaving(false);
    }
  };
  return { state, saving, write };
}

/** A label shrinks and wraps inside its fixed-height cell, so no cell ever overflows. */
const LABEL = "min-w-0 text-ui font-medium leading-tight whitespace-normal";
const CELL =
  "flex h-12 min-w-0 items-center gap-1.5 px-3 whitespace-nowrap @min-[640px]:gap-2 @min-[640px]:px-3.5";

function Card() {
  const { state, saving, write } = useMasterSave();
  const briefLabel = useId();
  const alertsLabel = useId();
  const cardsLabel = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const loaded = !!state;
  const [focused, setFocused] = useState(false);

  // Arriving from the brief's link: a disabled select cannot take focus, so wait for the state.
  useEffect(() => {
    if (focused || !loaded || window.location.hash !== HASH) return;
    setFocused(true);
    card.current?.scrollIntoView?.({ block: "center" });
    trigger.current?.focus();
  }, [focused, loaded]);

  const briefAt = state?.master_brief_at ?? DEFAULT_BRIEF_AT;
  return (
    // The cells share a row only when the card itself is wide enough: the brief takes a full row
    // from 340 px (the two switches share the next), and all three sit in one row from 640 px.
    // The settings sit beside the sidebar from a 768 px window up, so the viewport says little.
    <div ref={card} id="master-chat" className="@container" data-testid="ae-master-chat">
      <div className="grid grid-cols-1 @min-[300px]:grid-cols-2 @min-[640px]:grid-cols-3">
        <div
          className={`${CELL} @min-[300px]:col-span-2 @min-[640px]:col-span-1`}
          data-testid="ae-master-brief"
        >
          <ClockIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span id={briefLabel} className={LABEL}>
            {AE_SETTING_HINTS["master.brief"].label}
          </span>
          <AeHint id="master.brief" />
          <span className="flex-1" />
          <Select
            value={briefAt}
            disabled={!loaded || saving}
            onValueChange={(next) => void write({ master_brief_at: next })}
            componentId="settings.general.master_brief_at"
            valueHasNoPii
          >
            <SelectTrigger
              ref={trigger}
              size="sm"
              aria-labelledby={briefLabel}
              data-testid="ae-master-brief-select"
              className="shrink-0"
            >
              <SelectValue>{briefAt === "off" ? "Off" : briefAt}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="off" data-testid="ae-master-brief-off">
                Off
              </SelectItem>
              {/* The server accepts any quarter hour up to 21:45, so a stored 04:00 stays pickable. */}
              {briefAt !== "off" && !BRIEF_TIMES.includes(briefAt) && (
                <SelectItem value={briefAt}>{briefAt}</SelectItem>
              )}
              {BRIEF_TIMES.map((time) => (
                <SelectItem key={time} value={time}>
                  {time}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div
          className={`${CELL} border-t border-border @min-[640px]:border-t-0 @min-[640px]:border-l`}
          data-testid="ae-master-alerts"
        >
          <BellIcon
            className="hidden size-4 shrink-0 text-muted-foreground @min-[640px]:block"
            aria-hidden="true"
          />
          <span id={alertsLabel} className={LABEL}>
            {AE_SETTING_HINTS["master.alerts"].label}
          </span>
          <AeHint id="master.alerts" />
          <Switch
            aria-labelledby={alertsLabel}
            checked={state?.master_alerts !== false}
            disabled={!loaded || saving}
            onCheckedChange={(next) => void write({ master_alerts: next })}
            data-testid="ae-master-alerts-toggle"
            className="ml-auto shrink-0"
            componentId="settings.general.master_alerts"
          />
        </div>
        <div
          className={`${CELL} border-t border-border @min-[300px]:border-l @min-[640px]:border-t-0`}
          data-testid="ae-master-cards"
        >
          <Layers2Icon
            className="hidden size-4 shrink-0 text-muted-foreground @min-[640px]:block"
            aria-hidden="true"
          />
          <span id={cardsLabel} className={LABEL}>
            {AE_SETTING_HINTS["master.cards_per_call"].label}
          </span>
          <AeHint id="master.cards_per_call" />
          <Switch
            aria-labelledby={cardsLabel}
            checked={state?.master_cards_per_call === 1}
            disabled={!loaded || saving}
            onCheckedChange={(next) => void write({ master_cards_per_call: next ? 1 : null })}
            data-testid="ae-master-cards-toggle"
            className="ml-auto shrink-0"
            componentId="settings.general.master_cards_per_call"
          />
        </div>
      </div>
    </div>
  );
}

/** The Master chat group; nothing outside a query client (the settings page's tests render without one). */
export function AeMasterChatSettings() {
  if (!useContext(QueryClientContext)) return null;
  return (
    <SettingsGroup
      title="Master chat"
      testId="settings-group-master-chat"
      contentClassName="overflow-hidden p-0"
    >
      <Card />
    </SettingsGroup>
  );
}
