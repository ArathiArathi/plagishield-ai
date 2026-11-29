import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Loader2, ShieldAlert, ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function TwoFactorCard() {
  const [loading, setLoading] = useState(true);
  const [verifiedFactorId, setVerifiedFactorId] = useState<string | null>(null);
  const [enrolling, setEnrolling] = useState(false);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [pendingFactorId, setPendingFactorId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [verifying, setVerifying] = useState(false);

  const loadFactors = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (!error && data) {
        const verified = data.totp?.find((f) => f.status === "verified");
        setVerifiedFactorId(verified?.id ?? null);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadFactors();
  }, []);

  const handleStartEnroll = async () => {
    setEnrolling(true);
    try {
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "PlagiShield Authenticator",
      });
      if (error || !data) {
        toast.error(error?.message ?? "Could not start TOTP 2FA enrollment.");
        return;
      }
      setPendingFactorId(data.id);
      setQrCode(data.totp.qr_code);
      setSecret(data.totp.secret);
    } finally {
      setEnrolling(false);
    }
  };

  const handleVerifyEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingFactorId || code.trim().length < 6) {
      toast.error("Enter the 6-digit code from your authenticator app.");
      return;
    }
    setVerifying(true);
    try {
      const { error } = await supabase.auth.mfa.challengeAndVerify({
        factorId: pendingFactorId,
        code: code.trim(),
      });
      if (error) {
        toast.error(error.message);
        return;
      }
      toast.success("Two-factor authentication (TOTP) enabled!");
      setVerifiedFactorId(pendingFactorId);
      setPendingFactorId(null);
      setQrCode(null);
      setSecret(null);
      setCode("");
    } finally {
      setVerifying(false);
    }
  };

  const handleDisable = async () => {
    if (!verifiedFactorId) return;
    setVerifying(true);
    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId: verifiedFactorId });
      if (error) {
        toast.error(error.message);
        return;
      }
      toast.success("Two-factor authentication disabled.");
      setVerifiedFactorId(null);
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <p className="text-sm font-medium text-foreground">Two-factor authentication (TOTP)</p>
            {loading ? null : verifiedFactorId ? (
              <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 text-[10px]">
                <CheckCircle2 className="mr-1 h-3 w-3" />
                Enabled
              </Badge>
            ) : (
              <Badge variant="outline" className="text-[10px]">
                Not enrolled
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Protect your account with an authenticator app (Google Authenticator, Authy, 1Password).
          </p>
        </div>

        <div>
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : verifiedFactorId ? (
            <Button
              variant="outline"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={handleDisable}
              disabled={verifying}
            >
              <ShieldAlert className="mr-1.5 h-3.5 w-3.5" />
              Disable 2FA
            </Button>
          ) : !qrCode ? (
            <Button size="sm" onClick={handleStartEnroll} disabled={enrolling}>
              {enrolling ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
              )}
              Enable 2FA
            </Button>
          ) : null}
        </div>
      </div>

      {qrCode && (
        <form
          onSubmit={handleVerifyEnroll}
          className="rounded-lg border border-primary/30 bg-primary/5 p-4 space-y-4"
        >
          <div className="flex flex-col sm:flex-row gap-4 items-center">
            <img
              src={qrCode}
              alt="TOTP QR Code"
              className="h-36 w-36 rounded-md border bg-white p-1.5 shrink-0"
            />
            <div className="space-y-2 text-xs">
              <p className="font-semibold text-foreground">
                1. Scan this QR code in your Authenticator app
              </p>
              {secret && (
                <p className="text-muted-foreground">
                  Manual key:{" "}
                  <code className="rounded bg-background px-1.5 py-0.5 font-mono text-foreground border">
                    {secret}
                  </code>
                </p>
              )}
              <div className="space-y-1.5 pt-1">
                <Label htmlFor="totp-code" className="text-xs">
                  2. Enter 6-digit verification code
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="totp-code"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="000000"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                    className="w-36 font-mono tracking-widest"
                  />
                  <Button type="submit" size="sm" disabled={verifying || code.length < 6}>
                    {verifying ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                    Verify &amp; Activate
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setQrCode(null);
                      setSecret(null);
                      setPendingFactorId(null);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
