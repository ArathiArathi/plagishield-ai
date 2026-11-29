import { createFileRoute } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { toast } from "sonner";
import {
  ShieldCheck,
  Cpu,
  Lock,
  Database,
  Trash2,
  RefreshCw,
  Zap,
  CheckCircle2,
  KeyRound,
  Eye,
  EyeOff,
  Copy,
  Plus,
  Cloud,
  ExternalLink,
  Sparkles,
  CheckCircle,
  CreditCard,
  Check,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { useUserProfile } from "@/hooks/use-user-profile";
import {
  useSubscription,
  SUBSCRIPTION_PLANS,
  type SubscriptionPlanId,
} from "@/hooks/use-subscription";
import { UpgradeModal } from "@/components/subscription/UpgradeModal";
import { secureUserCache, type CacheStats } from "@/lib/cache/secure-cache";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Settings — PlagiShield AI" },
      { name: "description", content: "Profile, security, secure cache, and integrations." },
    ],
  }),
  component: SettingsPage,
});

function SettingsPage() {
  const { profile, fullName, role, updateProfile, isUpdating } = useUserProfile();
  const {
    planId,
    plan,
    docsUsed,
    docLimit,
    isLimitReached,
    usagePercent,
    subscriptionStatus,
    currentPeriodEnd,
    hasBillingCustomer,
    openBillingPortal,
    transactions,
  } = useSubscription();
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    institution: "",
  });

  const [cacheStats, setCacheStats] = useState<CacheStats>({
    hits: 0,
    misses: 0,
    memoryEntries: 0,
    storageEntries: 0,
    hitRatio: "0%",
  });

  // Remove legacy local-only integration flags. They never represented authenticated connections.
  useEffect(() => {
    if (profile?.id) localStorage.removeItem(`plagishield_integrations_${profile.id}`);
  }, [profile?.id]);

  // Sync profile data into local form once loaded
  useEffect(() => {
    if (profile) {
      setForm({
        firstName: profile.first_name || "",
        lastName: profile.last_name || "",
        institution: profile.institution || "",
      });
    }
  }, [profile]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const billingResult = params.get("billing");
    if (billingResult === "success") {
      toast.success(
        "Payment completed. Your plan will update after Stripe confirms the subscription.",
      );
    } else if (billingResult === "cancelled") {
      toast.info("Checkout was cancelled. No plan change was made.");
    }
    if (billingResult) {
      params.delete("billing");
      const query = params.toString();
      window.history.replaceState(
        {},
        "",
        `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
      );
    }
  }, []);

  // Load cache stats
  const refreshStats = () => {
    setCacheStats(secureUserCache.getStats());
  };

  useEffect(() => {
    refreshStats();
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateProfile({
        first_name: form.firstName.trim(),
        last_name: form.lastName.trim(),
        institution: form.institution.trim(),
      });
      toast.success("Profile saved and secure cache refreshed");
      refreshStats();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update profile");
    }
  };

  const handleClearCache = () => {
    secureUserCache.clearAll();
    refreshStats();
    toast.success("Cache memory and encrypted storage flushed successfully");
  };

  const handleInspectSession = async () => {
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      if (!data.session) {
        toast.error("No active authenticated session was found. Please sign in again.");
        return;
      }
      const expiry = data.session.expires_at
        ? new Date(data.session.expires_at * 1000).toLocaleString()
        : "not provided by the authentication server";
      toast.info(`Authenticated session is active. Expiry: ${expiry}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not inspect the current session.");
    }
  };

  const initials = (fullName.slice(0, 2) || "··").toUpperCase();
  const billingStatusLabel =
    subscriptionStatus === "inactive" ? "Free plan" : subscriptionStatus.replaceAll("_", " ");
  const periodEndLabel = currentPeriodEnd ? new Date(currentPeriodEnd).toLocaleDateString() : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Manage your profile, subscription, security, encrypted cache memory, and integrations."
      />

      <Tabs defaultValue="profile">
        <TabsList className="grid w-full grid-cols-2 md:grid-cols-6 h-auto p-1 gap-1">
          <TabsTrigger value="profile">Profile</TabsTrigger>
          <TabsTrigger value="subscription" className="gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            Subscription
          </TabsTrigger>
          <TabsTrigger value="cache">Secure Cache</TabsTrigger>
          <TabsTrigger value="security">Security</TabsTrigger>
          <TabsTrigger value="notifications">Notifications</TabsTrigger>
          <TabsTrigger value="api">Integrations</TabsTrigger>
        </TabsList>

        {/* Subscription Tab */}
        <TabsContent value="subscription" className="mt-5 space-y-6">
          <Card className="p-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <CreditCard className="h-5 w-5 text-primary" />
                  <h3 className="text-lg font-semibold text-foreground">Current Subscription</h3>
                  <Badge variant="outline" className="border-primary/40 text-primary font-semibold">
                    {plan.name}
                  </Badge>
                  <Badge variant="secondary" className="capitalize">
                    {billingStatusLabel}
                  </Badge>
                  {plan.badge && (
                    <Badge
                      variant="secondary"
                      className="bg-primary/10 text-primary border-primary/20"
                    >
                      {plan.badge}
                    </Badge>
                  )}
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  You are on the <span className="font-medium text-foreground">{plan.name}</span>.
                  Document uploads this month are counted against your plan's allowance.
                  {periodEndLabel && (
                    <span className="block mt-1">
                      Current billing period ends {periodEndLabel}.
                    </span>
                  )}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Button onClick={() => setUpgradeOpen(true)} className="gap-2 shadow-sm">
                  <Sparkles className="h-4 w-4" />
                  {planId === "free" ? "Choose a plan" : "View plans"}
                </Button>
                {hasBillingCustomer && (
                  <Button
                    variant="outline"
                    onClick={() => void openBillingPortal()}
                    className="gap-2"
                  >
                    <CreditCard className="h-4 w-4" />
                    Manage billing
                  </Button>
                )}
              </div>
            </div>

            <Separator className="my-5" />

            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-foreground">Monthly Document Usage</span>
                <span className="font-semibold text-foreground">
                  {docsUsed} / {docLimit} documents used this month (
                  {Math.max(0, docLimit - docsUsed)} remaining)
                </span>
              </div>
              <Progress value={usagePercent} className="h-3" />
              <p className="text-xs text-muted-foreground">
                {isLimitReached
                  ? "You have used this month's document allowance. Upgrade to Pro, Plus, or Premium for a higher monthly allowance."
                  : `${Math.round(100 - usagePercent)}% of your document quota is still available.`}
              </p>
            </div>
          </Card>

          {/* Tier comparison cards */}
          <div>
            <div className="mb-4">
              <h4 className="text-base font-semibold text-foreground">
                Available Subscription Tiers
              </h4>
              <p className="text-xs text-muted-foreground">
                Select a plan tailored to your academic or institutional research volume.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
              {(Object.keys(SUBSCRIPTION_PLANS) as SubscriptionPlanId[]).map((tierKey) => {
                const tier = SUBSCRIPTION_PLANS[tierKey];
                const isCurrent = planId === tierKey;
                return (
                  <Card
                    key={tier.id}
                    className={`p-5 flex flex-col justify-between transition-all ${
                      isCurrent
                        ? "border-primary shadow-md ring-2 ring-primary/20 bg-primary/[0.02]"
                        : "border-border hover:border-border/80"
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <h5 className="font-semibold text-foreground">{tier.name}</h5>
                        {isCurrent && (
                          <Badge
                            variant="secondary"
                            className="bg-primary/10 text-primary border-primary/20 text-[10px]"
                          >
                            Current
                          </Badge>
                        )}
                      </div>
                      <div className="mt-2 flex items-baseline gap-1">
                        <span className="text-2xl font-bold text-foreground">
                          {tier.priceMonthly === 0
                            ? "Free"
                            : `₹${tier.priceMonthly.toLocaleString("en-IN")}`}
                        </span>
                        {tier.priceMonthly > 0 && (
                          <span className="text-xs text-muted-foreground">/mo</span>
                        )}
                      </div>
                      <p className="mt-1 text-xs font-medium text-primary">
                        {tier.docLimit} document limit
                      </p>

                      <Separator className="my-3" />

                      <ul className="space-y-2 text-xs text-muted-foreground">
                        {tier.features.map((feat) => (
                          <li key={feat} className="flex items-start gap-2">
                            <Check className="h-3.5 w-3.5 text-primary shrink-0 mt-0.5" />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="mt-5 pt-3 border-t border-border/50">
                      {isCurrent ? (
                        <Button variant="outline" size="sm" className="w-full" disabled>
                          Active Plan
                        </Button>
                      ) : (
                        <Button
                          variant={tier.popular ? "default" : "outline"}
                          size="sm"
                          className="w-full"
                          onClick={() => setUpgradeOpen(true)}
                        >
                          View secure checkout
                        </Button>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          </div>

          {transactions.length > 0 && (
            <Card className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-base font-semibold text-foreground">
                    Transaction History (Sandbox)
                  </h4>
                  <p className="text-xs text-muted-foreground">
                    Recent simulated subscription payments in this workspace.
                  </p>
                </div>
                <Badge variant="outline" className="text-[11px]">
                  {transactions.length} record(s)
                </Badge>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Transaction ID</th>
                      <th className="py-2 pr-3 font-medium">Plan</th>
                      <th className="py-2 pr-3 font-medium">Payment Method</th>
                      <th className="py-2 pr-3 font-medium">Amount</th>
                      <th className="py-2 pr-3 font-medium">Date</th>
                      <th className="py-2 font-medium text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transactions.map((tx) => (
                      <tr key={tx.id} className="border-b last:border-0">
                        <td className="py-2.5 pr-3 font-mono font-medium">{tx.id}</td>
                        <td className="py-2.5 pr-3">
                          {tx.planName} ({tx.billingCycle})
                        </td>
                        <td className="py-2.5 pr-3 text-muted-foreground">{tx.paymentMethod}</td>
                        <td className="py-2.5 pr-3 font-medium">
                          ₹{tx.amountInr.toLocaleString("en-IN")}
                        </td>
                        <td className="py-2.5 pr-3 text-muted-foreground">
                          {new Date(tx.createdAt).toLocaleDateString()}
                        </td>
                        <td className="py-2.5 text-right">
                          <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 text-[10px]">
                            Succeeded
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </TabsContent>

        {/* Profile Tab */}
        <TabsContent value="profile" className="mt-5">
          <Card className="p-6">
            <form onSubmit={handleSaveProfile} className="space-y-6">
              <div className="flex items-center gap-4">
                <Avatar className="h-16 w-16">
                  <AvatarFallback className="bg-primary/10 text-lg font-semibold text-primary">
                    {initials}
                  </AvatarFallback>
                </Avatar>
                <div>
                  <h3 className="font-semibold text-foreground">{fullName}</h3>
                  <div className="flex items-center gap-2 mt-0.5">
                    <Badge variant="outline" className="capitalize text-xs font-normal">
                      {role.replace("_", " ")}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {form.institution || "Academic User"}
                    </span>
                  </div>
                </div>
              </div>

              <Separator />

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="firstName">First name</Label>
                  <Input
                    id="firstName"
                    value={form.firstName}
                    onChange={(e) => setForm((f) => ({ ...f, firstName: e.target.value }))}
                    placeholder="First name"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="lastName">Last name</Label>
                  <Input
                    id="lastName"
                    value={form.lastName}
                    onChange={(e) => setForm((f) => ({ ...f, lastName: e.target.value }))}
                    placeholder="Last name"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="email">Email</Label>
                  <Input id="email" value={profile?.email || ""} disabled className="bg-muted/50" />
                  <p className="text-[11px] text-muted-foreground">
                    Linked to Supabase authentication
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="institution">Institution / Organization</Label>
                  <Input
                    id="institution"
                    value={form.institution}
                    onChange={(e) => setForm((f) => ({ ...f, institution: e.target.value }))}
                    placeholder="e.g. Stanford University"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button type="submit" disabled={isUpdating}>
                  {isUpdating ? "Saving…" : "Save changes"}
                </Button>
              </div>
            </form>
          </Card>
        </TabsContent>

        {/* Cache Memory & Security Tab */}
        <TabsContent value="cache" className="mt-5 space-y-5">
          <Card className="p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <Cpu className="h-5 w-5 text-primary" />
                  <h3 className="text-base font-semibold text-foreground">Secure Cache Memory</h3>
                  <Badge
                    variant="secondary"
                    className="bg-success/15 text-success border-success/30"
                  >
                    Active (RAM + Storage)
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground max-w-xl">
                  User data, document catalogs, and workspace metrics are cached in high-speed
                  memory so the system avoids repeated database requests. Cached records are
                  cryptographically salted, SHA-256 hashed, and AES-256-GCM encrypted.
                </p>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={refreshStats}>
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  Refresh
                </Button>
                <Button variant="destructive" size="sm" onClick={handleClearCache}>
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                  Clear Cache
                </Button>
              </div>
            </div>

            <Separator className="my-5" />

            {/* Cache Metrics Grid */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-border bg-muted/20 p-3.5">
                <p className="text-xs text-muted-foreground">Hit Ratio</p>
                <p className="mt-1 text-2xl font-semibold text-primary">{cacheStats.hitRatio}</p>
                <p className="text-[10px] text-muted-foreground mt-0.5">Efficiency percentage</p>
              </div>
              <div className="rounded-lg border border-border bg-muted/20 p-3.5">
                <p className="text-xs text-muted-foreground">Cache Hits</p>
                <p className="mt-1 text-2xl font-semibold text-foreground">{cacheStats.hits}</p>
                <p className="text-[10px] text-muted-foreground mt-0.5">Database hits saved</p>
              </div>
              <div className="rounded-lg border border-border bg-muted/20 p-3.5">
                <p className="text-xs text-muted-foreground">In-Memory (L1)</p>
                <p className="mt-1 text-2xl font-semibold text-foreground">
                  {cacheStats.memoryEntries}
                </p>
                <p className="text-[10px] text-muted-foreground mt-0.5">Sub-ms RAM objects</p>
              </div>
              <div className="rounded-lg border border-border bg-muted/20 p-3.5">
                <p className="text-xs text-muted-foreground">Encrypted Storage (L2)</p>
                <p className="mt-1 text-2xl font-semibold text-foreground">
                  {cacheStats.storageEntries}
                </p>
                <p className="text-[10px] text-muted-foreground mt-0.5">AES-GCM items at rest</p>
              </div>
            </div>

            <Separator className="my-5" />

            {/* Cryptographic Protection Features */}
            <div className="space-y-3">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Cryptographic Protection Standards
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="flex items-start gap-3 rounded-lg border border-border/80 p-3 bg-card">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <KeyRound className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-xs font-medium text-foreground">SHA-256 Key Salting</p>
                    <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">
                      Cache keys are hashed deterministically so internal database identifiers and
                      queries are never stored in plaintext.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-lg border border-border/80 p-3 bg-card">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-success/10 text-success">
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-xs font-medium text-foreground">Anti-Tamper Digest</p>
                    <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">
                      Each payload includes an HMAC/SHA-256 checksum. Any tampered or corrupted
                      record is automatically rejected and evicted.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-lg border border-border/80 p-3 bg-card">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-info/10 text-info">
                    <Lock className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-xs font-medium text-foreground">AES-256-GCM at Rest</p>
                    <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">
                      Web Crypto API encrypts persisted cache items with random 12-byte
                      initialization vectors per entry.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </Card>
        </TabsContent>

        {/* Security Tab */}
        <TabsContent value="security" className="mt-5">
          <Card className="p-6 space-y-5">
            <Row
              title="Google Single Sign-On (OAuth)"
              desc="Google sign-in is available only after the provider and redirect URLs are configured in Supabase Auth."
              control={
                <Badge variant="secondary" className="bg-success/15 text-success border-success/30">
                  <CheckCircle2 className="mr-1 h-3 w-3" /> Verify setup
                </Badge>
              }
            />
            <Separator />
            <Row
              title="Database Row-Level Security (RLS)"
              desc="All documents, analyses, and profiles are owner-isolated in Supabase PostgreSQL."
              control={
                <Badge variant="secondary" className="bg-primary/10 text-primary border-primary/20">
                  Active
                </Badge>
              }
            />
            <Separator />
            <Row
              title="Two-factor authentication"
              desc="Enable TOTP MFA in Supabase Dashboard → Authentication → Multi-Factor Authentication, then wire supabase.auth.mfa.enroll()."
              control={<Badge variant="outline">Not configured</Badge>}
            />
            <Separator />
            <Row
              title="Active session"
              desc="Session encrypted and authenticated with JWT Bearer tokens."
              control={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleInspectSession}
                >
                  Inspect Session
                </Button>
              }
            />
          </Card>
        </TabsContent>

        {/* Notifications Tab */}
        <TabsContent value="notifications" className="mt-5">
          <Card className="p-6 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-foreground">Email notifications</h3>
              <Badge variant="outline">Not configured</Badge>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Email delivery is not connected yet. To enable analysis-complete alerts, flagged
              document alerts, and weekly digests, configure Custom SMTP (Resend/SendGrid/SES) in
              Supabase Dashboard → Authentication → SMTP Settings, or set{" "}
              <code className="rounded bg-muted px-1 py-0.5 text-[11px]">RESEND_API_KEY</code> on
              the server (see <code className="rounded bg-muted px-1 py-0.5 text-[11px]">CONFIGURATION_GUIDE.md</code>).
            </p>
          </Card>
        </TabsContent>

        {/* API & Integrations Tab */}
        <TabsContent value="api" className="mt-5 space-y-6">
          {/* Integrations Card */}
          <Card className="p-6 space-y-5">
            <div>
              <div className="flex items-center gap-2">
                <Cloud className="h-5 w-5 text-primary" />
                <h3 className="text-base font-semibold text-foreground">
                  Integration availability
                </h3>
              </div>
              <p className="text-xs text-muted-foreground mt-1 max-w-xl">
                These connectors require server-side OAuth client secrets or institutional API
                tokens. See <code className="rounded bg-muted px-1 py-0.5 text-[11px]">CONFIGURATION_GUIDE.md</code>{" "}
                for step-by-step setup instructions for Google Drive, OneDrive, Canvas, and Moodle.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {[
                {
                  name: "Google Drive",
                  description: "Importing from Drive requires Google OAuth consent and a configured Drive API integration.",
                  icon: Cloud,
                },
                {
                  name: "Microsoft 365 / OneDrive",
                  description: "OneDrive file access requires Microsoft OAuth consent and a configured Microsoft Graph integration.",
                  icon: Cloud,
                },
                {
                  name: "Canvas LMS",
                  description: "Canvas synchronization requires a server-side API integration and institution-specific credentials.",
                  icon: ExternalLink,
                },
                {
                  name: "Moodle LMS",
                  description: "Moodle synchronization requires a server-side Web Services integration and institution-specific credentials.",
                  icon: ExternalLink,
                },
              ].map((integration) => {
                const Icon = integration.icon;
                return (
                  <div
                    key={integration.name}
                    className="flex flex-col justify-between rounded-xl border border-border bg-card p-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                            <Icon className="h-4 w-4" />
                          </div>
                          <span className="font-semibold text-sm text-foreground">
                            {integration.name}
                          </span>
                        </div>
                        <Badge variant="outline" className="shrink-0 text-[10px]">
                          Not configured
                        </Badge>
                      </div>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {integration.description}
                      </p>
                    </div>
                    <div className="mt-4 border-t border-border/50 pt-3">
                      <Button variant="outline" size="sm" className="w-full text-xs" disabled>
                        Integration unavailable
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </TabsContent>
      </Tabs>

      <UpgradeModal open={upgradeOpen} onOpenChange={setUpgradeOpen} />
    </div>
  );
}

function Row({ title, desc, control }: { title: string; desc: string; control: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="text-xs text-muted-foreground">{desc}</p>
      </div>
      {control}
    </div>
  );
}
