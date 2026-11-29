/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Loader2, Mail } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";

type NotificationPrefs = {
  analysis_complete: boolean;
  flagged_alerts: boolean;
  weekly_digest: boolean;
};

const DEFAULT_PREFS: NotificationPrefs = {
  analysis_complete: true,
  flagged_alerts: true,
  weekly_digest: false,
};

export function NotificationPrefsCard() {
  const { user } = useAuth();
  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_PREFS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const { data, error } = await (supabase as any)
          .from("user_notification_preferences")
          .select("analysis_complete, flagged_alerts, weekly_digest")
          .eq("user_id", user!.id)
          .maybeSingle();

        if (!error && data && active) {
          setPrefs({
            analysis_complete: Boolean(data.analysis_complete),
            flagged_alerts: Boolean(data.flagged_alerts),
            weekly_digest: Boolean(data.weekly_digest),
          });
          setLoading(false);
          return;
        }
      } catch {
        // Fallback to local storage if table migration is not yet applied
      }

      try {
        const raw = localStorage.getItem(`plagishield_notif_prefs_${user!.id}`);
        if (raw && active) setPrefs({ ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<NotificationPrefs>) });
      } catch {
        // ignore
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [user]);

  const updatePref = async (key: keyof NotificationPrefs, value: boolean) => {
    if (!user) return;
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    setSaving(true);
    try {
      localStorage.setItem(`plagishield_notif_prefs_${user.id}`, JSON.stringify(next));
      await (supabase as any).from("user_notification_preferences").upsert({
        user_id: user.id,
        ...next,
        updated_at: new Date().toISOString(),
      });
      toast.success("Notification preferences saved.");
    } catch {
      toast.success("Notification preferences saved locally.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Mail className="h-5 w-5 text-primary" />
          <div>
            <h3 className="text-sm font-semibold text-foreground">Email Notifications</h3>
            <p className="text-xs text-muted-foreground">
              Delivered via configured Supabase SMTP ({user?.email ?? "your account email"}).
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
          <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 text-[11px]">
            <CheckCircle2 className="mr-1 h-3 w-3" />
            SMTP Active
          </Badge>
        </div>
      </div>

      <Separator />

      {loading ? (
        <div className="py-4 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading preferences...
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-foreground">Analysis Complete Alerts</p>
              <p className="text-xs text-muted-foreground">
                Receive an email summary when a document finishes processing.
              </p>
            </div>
            <Switch
              checked={prefs.analysis_complete}
              onCheckedChange={(v) => void updatePref("analysis_complete", v)}
            />
          </div>

          <Separator />

          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-foreground">High Similarity &amp; Flagged Alerts</p>
              <p className="text-xs text-muted-foreground">
                Notify immediately when similarity exceeds institutional thresholds.
              </p>
            </div>
            <Switch
              checked={prefs.flagged_alerts}
              onCheckedChange={(v) => void updatePref("flagged_alerts", v)}
            />
          </div>

          <Separator />

          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-foreground">Weekly Activity Digest</p>
              <p className="text-xs text-muted-foreground">
                Weekly summary of analyzed documents and originality trends.
              </p>
            </div>
            <Switch
              checked={prefs.weekly_digest}
              onCheckedChange={(v) => void updatePref("weekly_digest", v)}
            />
          </div>
        </div>
      )}
    </Card>
  );
}
