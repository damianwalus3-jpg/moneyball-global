import { Link, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { AlertTriangle, Loader2, Trash2, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { SETTLEMENT_LABELS } from "@/lib/domain";
import logo from "@/assets/logo.png";
import type { Market, Settlement, Verdict } from "@/lib/types";
import { cn } from "@/lib/utils";

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-header mb-6 flex flex-col gap-4 border-b border-border/70 pb-5 sm:mb-7 sm:flex-row sm:items-end sm:justify-between">
      <div className="page-header__watermark" aria-hidden="true">
        <span />
        <img src={logo} alt="" />
      </div>
      <div className="page-header__main min-w-0">
        {eyebrow && <div className="eyebrow mb-3 inline-flex w-fit items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-3 py-1.5 text-primary"><span className="inline-block size-1.5 rounded-full bg-primary shadow-[0_0_10px_var(--primary)]" />{eyebrow}</div>}
        <h1 className="font-display text-4xl font-bold leading-none tracking-wide sm:text-5xl">{title}</h1>
        {description && <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-[15px]">{description}</p>}
      </div>
      {actions && <div className="page-header__actions flex w-full flex-wrap gap-2 sm:w-auto sm:justify-end [&_button]:min-h-10">{actions}</div>}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="surface-card empty-state flex flex-col items-center border-dashed px-6 py-12 text-center">
      <div className="mb-3 flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Icon className="size-6" />
      </div>
      <h3 className="text-xl font-semibold uppercase">{title}</h3>
      {description && <p className="mt-1 max-w-md text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "default",
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: LucideIcon;
  tone?: "default" | "primary" | "warning" | "danger";
  className?: string;
}) {
  return (
    <div data-tone={tone} className={cn(tone === "primary" ? "surface-hero" : "surface-card", "metric-card relative min-h-32 overflow-hidden p-4 sm:p-5", tone === "warning" && "border-warning/25", tone === "danger" && "border-destructive/25", className)}>
      <div className="flex items-center justify-between gap-3">
        <span className="eyebrow leading-snug">{label}</span>
        {Icon && (
          <span className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-xl border",
            tone === "primary" && "border-primary/25 bg-primary/10 text-primary",
            tone === "warning" && "border-warning/20 bg-warning/10 text-warning",
            tone === "danger" && "border-destructive/20 bg-destructive/10 text-destructive",
            tone === "default" && "border-border bg-muted/70 text-muted-foreground",
          )}>
            <Icon className="size-4" />
          </span>
        )}
      </div>
      <div className="num mt-3 text-3xl font-semibold leading-none tracking-tight sm:text-[2rem]">{value}</div>
      {hint && <div className="mt-2 text-xs leading-5 text-muted-foreground">{hint}</div>}
    </div>
  );
}

const SETTLE_VARIANT = { pending: "warning", won: "success", lost: "danger", void: "muted" } as const;

export function SettlementBadge({ status }: { status: Settlement | null | undefined }) {
  const s = status ?? "pending";
  return <Badge variant={SETTLE_VARIANT[s]}>{SETTLEMENT_LABELS[s]}</Badge>;
}

export function SelectionBadge({ status }: { status: Verdict | null | undefined }) {
  return status === "WYBRANY" ? (
    <Badge variant="selected">WYBRANY</Badge>
  ) : (
    <Badge variant="rejected">ODRZUCONY</Badge>
  );
}

export function TypeBadge({ type }: { type: Market }) {
  return <Badge variant={type === "DOUBLE_CHANCE" ? "info" : type === "GOALS" ? "success" : "outline"}>{type === "DOUBLE_CHANCE" ? "Double Chance" : type === "GOALS" ? "Gole / BTTS" : "1X2"}</Badge>;
}

export function PageLoader() {
  return (
    <div className="page-loader flex min-h-[40vh] items-center justify-center text-muted-foreground">
      <Loader2 className="mr-2 size-5 animate-spin" /> Wczytywanie danych…
    </div>
  );
}

export function DataError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <div className="surface-card mx-auto mt-6 max-w-xl p-6">
      <div className="flex items-center gap-2 text-destructive">
        <AlertTriangle className="size-5" />
        <h2 className="text-xl font-semibold uppercase">Nie udało się pobrać danych</h2>
      </div>
      <p className="mt-2 break-words text-sm text-muted-foreground">{error instanceof Error ? error.message : String(error)}</p>
      <p className="mt-2 text-sm text-muted-foreground">
        Jeśli to niezgodność tabel lub kolumn, uruchom diagnostykę schematu w ustawieniach.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          onClick={() => {
            router.invalidate();
            reset();
          }}
        >
          Spróbuj ponownie
        </Button>
        <Button variant="outline" asChild>
          <Link to="/ustawienia">Diagnostyka</Link>
        </Button>
      </div>
    </div>
  );
}

export function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
  className,
}: {
  label: string;
  htmlFor?: string | undefined;
  error?: string | undefined;
  hint?: string | undefined;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Label htmlFor={htmlFor} className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </Label>
      {children}
      {error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

export function ConfirmDelete({
  onConfirm,
  title = "Usunąć rekord?",
  description = "Tej operacji nie można cofnąć.",
  size = "icon",
  label,
}: {
  onConfirm: () => void;
  title?: string;
  description?: string;
  size?: "icon" | "sm";
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size={size}
        aria-label={label ?? "Usuń"}
        className="text-muted-foreground hover:text-destructive"
        onClick={() => setOpen(true)}
      >
        <Trash2 />
        {size === "sm" && (label ?? "Usuń")}
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent className="bg-card">
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Anuluj</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={onConfirm}
            >
              Usuń
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function NoGuarantee({ className }: { className?: string }) {
  return (
    <p className={cn("text-xs text-muted-foreground", className)}>
      Prawdopodobieństwa to szacunki modelu, nie gwarancja wygranej. Zakłady wiążą się z ryzykiem
      straty.
    </p>
  );
}
