import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  CreditCard,
  Download,
  Loader2,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from "lucide-react";
import {
  SUBSCRIPTION_PLANS,
  type BillingCycle,
  type SimulatedTransaction,
  type SubscriptionPlanId,
  useSubscription,
} from "@/hooks/use-subscription";
import { cn } from "@/lib/utils";

type CheckoutStep = "plans" | "checkout" | "processing" | "receipt";
type PaymentMethodType = "card" | "upi" | "netbanking";

export function UpgradeModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const {
    planId,
    activateDemoPlan,
    openBillingPortal,
    docsUsed,
    isDemo,
    hasBillingCustomer,
    subscriptionStatus,
  } = useSubscription();

  const [step, setStep] = useState<CheckoutStep>("plans");
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("monthly");
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlanId | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>("card");
  const [billingName, setBillingName] = useState("Arathi A");
  const [upiId, setUpiId] = useState("workspace@okicici");
  const [bankName, setBankName] = useState("HDFC Bank");
  const [processingMsg, setProcessingMsg] = useState("Authorizing payment with sandbox gateway...");
  const [receipt, setReceipt] = useState<SimulatedTransaction | null>(null);
  const [loadingPortal, setLoadingPortal] = useState(false);

  const plans = Object.values(SUBSCRIPTION_PLANS);
  const hasActiveSubscription =
    !isDemo && ["active", "trialing", "past_due", "unpaid"].includes(subscriptionStatus);

  const resetAndClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setStep("plans");
      setSelectedPlan(null);
      setReceipt(null);
    }
    onOpenChange(nextOpen);
  };

  const handleSelectPlan = (targetPlan: SubscriptionPlanId) => {
    if (targetPlan === planId) return;
    if (targetPlan === "free") {
      activateDemoPlan("free");
      resetAndClose(false);
      return;
    }
    setSelectedPlan(targetPlan);
    setStep("checkout");
  };

  const handleConfirmSimulatedPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlan) return;
    setStep("processing");
    setProcessingMsg("Authorizing payment with sandbox gateway...");

    await new Promise((r) => setTimeout(r, 900));
    setProcessingMsg("Confirming transaction & updating workspace allowance...");
    await new Promise((r) => setTimeout(r, 850));

    const methodLabel =
      paymentMethod === "card"
        ? "Simulated Card •••• 4242"
        : paymentMethod === "upi"
          ? `Simulated UPI (${upiId.trim() || "demo@upi"})`
          : `Simulated NetBanking (${bankName})`;

    const txn = activateDemoPlan(selectedPlan, billingCycle, methodLabel);
    setReceipt(txn);
    setStep("receipt");
  };

  const handleDownloadReceipt = () => {
    if (!receipt) return;
    const text = [
      "PLAGISHIELD AI — TRANSACTION RECEIPT (SANDBOX)",
      "==============================================",
      `Transaction ID : ${receipt.id}`,
      `Status         : ${receipt.status.toUpperCase()}`,
      `Date           : ${new Date(receipt.createdAt).toLocaleString()}`,
      `Customer       : ${billingName || "Workspace User"}`,
      `Plan           : ${receipt.planName} (${receipt.billingCycle})`,
      `Payment Method : ${receipt.paymentMethod}`,
      `Amount Paid    : INR ${receipt.amountInr.toLocaleString("en-IN")}`,
      "==============================================",
      "Note: Simulated transaction for sandbox testing prior to Stripe/Razorpay integration.",
    ].join("\n");

    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${receipt.id}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleManageBilling = async () => {
    setLoadingPortal(true);
    try {
      await openBillingPortal();
    } finally {
      setLoadingPortal(false);
    }
  };

  const checkoutPlan = selectedPlan ? SUBSCRIPTION_PLANS[selectedPlan] : null;
  const checkoutAmount = checkoutPlan
    ? billingCycle === "annual"
      ? checkoutPlan.priceAnnual
      : checkoutPlan.priceMonthly
    : 0;

  return (
    <Dialog open={open} onOpenChange={resetAndClose}>
      <DialogContent className="max-w-5xl p-6 sm:p-8 max-h-[90vh] overflow-y-auto">
        {step === "plans" && (
          <>
            <DialogHeader className="text-center sm:text-center">
              <div className="flex flex-wrap items-center justify-center gap-2 mb-2">
                <Badge
                  variant="outline"
                  className="w-fit gap-1 border-primary/30 bg-primary/10 text-primary"
                >
                  <CreditCard className="h-3.5 w-3.5" />
                  Subscription billing
                </Badge>
                <Badge
                  variant="secondary"
                  className="w-fit gap-1 border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-normal"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Simulated Checkout Ready
                </Badge>
              </div>
              <DialogTitle className="text-2xl font-semibold tracking-tight">
                Choose the allowance that fits your work
              </DialogTitle>
              <DialogDescription className="mx-auto mt-1 max-w-xl text-sm text-muted-foreground">
                Select a plan to go through the simulated checkout and transaction flow (Stripe &
                Razorpay integration ready).
              </DialogDescription>

              <div className="mt-4 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setBillingCycle("monthly")}
                  className={cn(
                    "rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors",
                    billingCycle === "monthly"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground",
                  )}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => setBillingCycle("annual")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors",
                    billingCycle === "annual"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground",
                  )}
                >
                  Annual
                  <Badge
                    variant="secondary"
                    className="bg-emerald-500/20 px-1.5 py-0 text-[10px] text-emerald-600 dark:text-emerald-400"
                  >
                    Save 20%
                  </Badge>
                </button>
              </div>
            </DialogHeader>

            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {plans.map((p) => {
                const isCurrent = p.id === planId;
                const monthlyEquivalent =
                  billingCycle === "monthly" ? p.priceMonthly : Math.round(p.priceAnnual / 12);
                return (
                  <div
                    key={p.id}
                    className={cn(
                      "relative flex flex-col justify-between rounded-xl border p-4 transition-colors",
                      p.popular
                        ? "border-primary bg-primary/[0.03] shadow-sm"
                        : isCurrent
                          ? "border-primary/50 bg-primary/5"
                          : "border-border bg-card hover:border-primary/40",
                    )}
                  >
                    {p.popular && (
                      <Badge className="absolute -top-2.5 left-1/2 -translate-x-1/2 bg-primary px-2 py-0.5 text-[10px] text-primary-foreground">
                        Most chosen
                      </Badge>
                    )}
                    <div>
                      <div className="flex items-center justify-between gap-1">
                        <h3 className="text-sm font-semibold text-foreground">{p.name}</h3>
                        {isCurrent && (
                          <Badge
                            variant="secondary"
                            className="border-primary/20 bg-primary/10 text-[10px] text-primary font-medium"
                          >
                            Active
                          </Badge>
                        )}
                      </div>
                      <div className="mt-3 flex items-baseline gap-1">
                        <span className="text-2xl font-bold tracking-tight text-foreground">
                          {p.priceMonthly === 0
                            ? "Free"
                            : `₹${monthlyEquivalent.toLocaleString("en-IN")}`}
                        </span>
                        {p.priceMonthly > 0 && (
                          <span className="text-xs text-muted-foreground">/month</span>
                        )}
                      </div>
                      {billingCycle === "annual" && p.priceAnnual > 0 && (
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          Billed ₹{p.priceAnnual.toLocaleString("en-IN")} once a year
                        </p>
                      )}
                      <p className="mt-3 rounded-md bg-muted/60 p-2 text-center text-xs">
                        <strong className="text-sm text-foreground">{p.docLimit}</strong>{" "}
                        <span className="text-muted-foreground">document reviews each month</span>
                      </p>
                      <ul className="mt-4 space-y-2 border-t border-border pt-4 text-xs text-muted-foreground">
                        {p.features.map((feature) => (
                          <li key={feature} className="flex items-start gap-2">
                            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                            <span className="leading-5">{feature}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="mt-5 space-y-1.5">
                      <Button
                        size="sm"
                        className="w-full text-xs"
                        variant={isCurrent ? "outline" : p.popular ? "default" : "secondary"}
                        disabled={isCurrent || hasActiveSubscription}
                        onClick={() => handleSelectPlan(p.id)}
                      >
                        {isCurrent ? "Current plan" : p.id === "free" ? "Switch to Free" : "Proceed to Checkout"}
                      </Button>
                      {isCurrent && isDemo && p.id !== "free" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="w-full text-[11px] h-7 text-muted-foreground hover:text-destructive"
                          onClick={() => handleSelectPlan("free")}
                        >
                          Reset to Free Tier
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-6 flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2 text-xs text-muted-foreground">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                <span>
                  {hasActiveSubscription
                    ? "You have an active production subscription. Use the portal to manage your card or billing details."
                    : `Your workspace currently uses ${docsUsed} document review(s). Sandbox checkout simulates full transaction processing with zero real charge.`}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {hasBillingCustomer && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={loadingPortal}
                    onClick={handleManageBilling}
                  >
                    <CreditCard className="mr-1.5 h-3.5 w-3.5" />
                    {loadingPortal ? "Opening…" : "Manage billing"}
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => resetAndClose(false)}>
                  Close
                </Button>
              </div>
            </div>
          </>
        )}

        {step === "checkout" && checkoutPlan && (
          <form onSubmit={handleConfirmSimulatedPayment} className="space-y-6">
            <DialogHeader>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="-ml-2 h-8 px-2 text-xs"
                  onClick={() => setStep("plans")}
                >
                  <ArrowLeft className="mr-1 h-3.5 w-3.5" />
                  Back to plans
                </Button>
                <Badge variant="secondary" className="text-[11px]">
                  Simulated Gateway (Stripe / Razorpay Sandbox)
                </Badge>
              </div>
              <DialogTitle className="text-xl">Complete Subscription Checkout</DialogTitle>
              <DialogDescription>
                Simulated payment processing — no real funds will be charged.
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-6 md:grid-cols-5">
              <div className="md:col-span-3 space-y-4">
                <div className="space-y-2">
                  <Label className="text-xs font-medium">Payment Method</Label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setPaymentMethod("card")}
                      className={cn(
                        "flex items-center justify-center gap-1.5 rounded-lg border p-2.5 text-xs font-medium transition-colors",
                        paymentMethod === "card"
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border hover:bg-muted/50",
                      )}
                    >
                      <CreditCard className="h-3.5 w-3.5" />
                      Card
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentMethod("upi")}
                      className={cn(
                        "flex items-center justify-center gap-1.5 rounded-lg border p-2.5 text-xs font-medium transition-colors",
                        paymentMethod === "upi"
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border hover:bg-muted/50",
                      )}
                    >
                      <Smartphone className="h-3.5 w-3.5" />
                      UPI
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentMethod("netbanking")}
                      className={cn(
                        "flex items-center justify-center gap-1.5 rounded-lg border p-2.5 text-xs font-medium transition-colors",
                        paymentMethod === "netbanking"
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border hover:bg-muted/50",
                      )}
                    >
                      <Building2 className="h-3.5 w-3.5" />
                      NetBanking
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="billing-name" className="text-xs">
                    Billing Name
                  </Label>
                  <Input
                    id="billing-name"
                    required
                    value={billingName}
                    onChange={(e) => setBillingName(e.target.value)}
                  />
                </div>

                {paymentMethod === "card" && (
                  <div className="space-y-3 rounded-lg border bg-muted/20 p-3.5">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Test Card Number</Label>
                      <Input readOnly value="4242 •••• •••• 4242" className="font-mono text-xs" />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label className="text-xs">Expiry</Label>
                        <Input readOnly value="12 / 29" className="font-mono text-xs" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs">CVC</Label>
                        <Input readOnly value="424" className="font-mono text-xs" />
                      </div>
                    </div>
                  </div>
                )}

                {paymentMethod === "upi" && (
                  <div className="space-y-1.5 rounded-lg border bg-muted/20 p-3.5">
                    <Label htmlFor="upi-id" className="text-xs">
                      Simulated UPI ID
                    </Label>
                    <Input
                      id="upi-id"
                      required
                      value={upiId}
                      onChange={(e) => setUpiId(e.target.value)}
                      placeholder="name@okicici"
                    />
                  </div>
                )}

                {paymentMethod === "netbanking" && (
                  <div className="space-y-1.5 rounded-lg border bg-muted/20 p-3.5">
                    <Label htmlFor="bank-name" className="text-xs">
                      Select Sandbox Bank
                    </Label>
                    <select
                      id="bank-name"
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs"
                    >
                      <option value="HDFC Bank">HDFC Bank (Sandbox)</option>
                      <option value="ICICI Bank">ICICI Bank (Sandbox)</option>
                      <option value="State Bank of India">State Bank of India (Sandbox)</option>
                      <option value="Axis Bank">Axis Bank (Sandbox)</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="md:col-span-2 rounded-xl border bg-muted/30 p-4 flex flex-col justify-between space-y-4">
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold">Order Summary</h4>
                  <div className="space-y-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Plan</span>
                      <span className="font-medium">{checkoutPlan.name}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Billing Cycle</span>
                      <span className="capitalize font-medium">{billingCycle}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Monthly Allowance</span>
                      <span className="font-medium">{checkoutPlan.docLimit} documents</span>
                    </div>
                    <div className="border-t pt-2 flex justify-between text-sm font-semibold">
                      <span>Total Due</span>
                      <span>₹{checkoutAmount.toLocaleString("en-IN")}</span>
                    </div>
                  </div>
                </div>

                <Button type="submit" className="w-full">
                  <ShieldCheck className="mr-1.5 h-4 w-4" />
                  Pay ₹{checkoutAmount.toLocaleString("en-IN")} &amp; Activate
                </Button>
              </div>
            </div>
          </form>
        )}

        {step === "processing" && (
          <div className="py-16 flex flex-col items-center justify-center text-center space-y-4">
            <DialogHeader className="sr-only">
              <DialogTitle>Processing Payment</DialogTitle>
              <DialogDescription>Simulating transaction authorization</DialogDescription>
            </DialogHeader>
            <Loader2 className="h-10 w-10 animate-spin text-primary" />
            <div className="space-y-1">
              <h3 className="text-lg font-semibold">Processing Simulated Transaction</h3>
              <p className="text-sm text-muted-foreground">{processingMsg}</p>
            </div>
          </div>
        )}

        {step === "receipt" && receipt && (
          <div className="py-4 space-y-6 max-w-lg mx-auto">
            <DialogHeader className="text-center sm:text-center">
              <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600">
                <CheckCircle2 className="h-7 w-7" />
              </div>
              <DialogTitle className="text-xl">Payment Succeeded &amp; Plan Activated</DialogTitle>
              <DialogDescription>
                Your workspace allowance has been upgraded to {receipt.planName}.
              </DialogDescription>
            </DialogHeader>

            <div className="rounded-xl border bg-muted/20 p-4 space-y-2.5 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Transaction ID</span>
                <span className="font-mono font-semibold">{receipt.id}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Plan</span>
                <span className="font-medium">
                  {receipt.planName} ({receipt.billingCycle})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Payment Method</span>
                <span className="font-medium">{receipt.paymentMethod}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Amount Paid</span>
                <span className="font-semibold text-emerald-600">
                  ₹{receipt.amountInr.toLocaleString("en-IN")}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Date</span>
                <span>{new Date(receipt.createdAt).toLocaleString()}</span>
              </div>
            </div>

            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="outline" size="sm" onClick={handleDownloadReceipt}>
                <Download className="mr-1.5 h-3.5 w-3.5" />
                Download Receipt
              </Button>
              <Button size="sm" onClick={() => resetAndClose(false)}>
                Done
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
