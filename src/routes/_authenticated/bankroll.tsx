import { createFileRoute } from "@tanstack/react-router";
import { Download, Pencil, Plus, Search, Wallet } from "lucide-react";
import { useState } from "react";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDelete, DataError, EmptyState, PageHeader, PageLoader, StatCard } from "@/components/app/ui-bits";
import { TransactionForm } from "@/components/forms/TransactionForm";
import { downloadFile, stamp, toCsv } from "@/lib/backup";
import { deleteD1BankrollTransaction } from "@/lib/d1-api";
import { bankrollBalance, signedAmount, TX_LABELS } from "@/lib/domain";
import { fmtMoney } from "@/lib/format";
import { bankrollPageQuery } from "@/lib/queries";
import { useAction } from "@/lib/use-action";
import { fmtDateTime } from "@/lib/time";
import type { BankrollTransaction, TransactionType } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/bankroll")({
  head: () => ({
    meta: [
      { title: "Bankroll — MONEYBALL GLOBAL 2.0" },
      { name: "description", content: "Rejestr wpłat, wypłat, stawek i wygranych. Saldo liczone wyłącznie z transakcji." },
      { property: "og:title", content: "Bankroll — MONEYBALL GLOBAL 2.0" },
      { property: "og:description", content: "Rejestr transakcji bankrolla." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(bankrollPageQuery()),
  pendingComponent: PageLoader,
  errorComponent: DataError,
  component: Bankroll,
});

function Bankroll() {
  const page = useSuspenseQuery(bankrollPageQuery()).data;
  const txs = page.transactions;
  const coupons = page.coupons;
  const queryClient = useQueryClient();
  const [edit, setEdit] = useState<BankrollTransaction | null>(null);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | "in" | "out">("all");
  const [search, setSearch] = useState("");
  const del = useAction(async (id: string) => { await deleteD1BankrollTransaction(id); await queryClient.invalidateQueries({ queryKey: ["d1-bankroll"] }); }, { success: "Usunięto transakcję i przeliczono saldo" });
  const balance = bankrollBalance(txs);
  const sum = (type: TransactionType) => txs.filter((transaction) => transaction.transaction_type === type).reduce((s, x) => s + Math.abs(Number(x.amount)), 0);
  const sorted = [...txs].sort((a, b) => (b.occurred_at ?? "").localeCompare(a.occurred_at ?? ""));
  const visibleSorted = sorted.filter((transaction) => {
    const signed = signedAmount(transaction);
    if (filter === "in" && signed < 0) return false;
    if (filter === "out" && signed >= 0) return false;
    const coupon = transaction.coupon_id ? coupons.find((item) => item.id === transaction.coupon_id) : null;
    const term = search.trim().toLocaleLowerCase("pl");
    return !term || [
      TX_LABELS[transaction.transaction_type],
      transaction.note,
      coupon?.name,
    ].some((value) => String(value ?? "").toLocaleLowerCase("pl").includes(term));
  });
  const couponName = (id: string | null) => (id ? coupons.find((c) => c.id === id)?.name ?? "kupon" : null);

  return (
    <div>
      <PageHeader
        eyebrow="Rejestr transakcji"
        title="Bankroll"
        description="Saldo wynika wyłącznie z zapisanych transakcji. Bez transakcji pokazujemy „brak danych”."
        actions={
          <>
            <Button
              variant="outline"
              disabled={txs.length === 0}
              onClick={() => downloadFile(`bankroll-${stamp()}.csv`, toCsv(txs as unknown as Record<string, unknown>[]), "text/csv")}
            >
              <Download /> CSV
            </Button>
            <Button
              onClick={() => {
                setEdit(null);
                setOpen(true);
              }}
            >
              <Plus /> Transakcja
            </Button>
          </>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard className="col-span-2 lg:col-span-1" label="Saldo" value={balance == null ? "brak danych" : fmtMoney(balance)} icon={Wallet} tone="primary" />
        <StatCard label="Wpłaty" value={txs.length ? fmtMoney(sum("deposit")) : "—"} />
        <StatCard label="Wypłaty" value={txs.length ? fmtMoney(sum("withdrawal")) : "—"} />
        <StatCard label="Stawki" value={txs.length ? fmtMoney(sum("stake")) : "—"} />
        <StatCard label="Wygrane" value={txs.length ? fmtMoney(sum("return")) : "—"} />
      </div>

      {sorted.length > 0 && (
        <section className="surface-card mb-4 p-3 sm:p-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Szukaj transakcji lub kuponu…" className="pl-9" />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant={filter === "all" ? "default" : "outline"} onClick={() => setFilter("all")}>Wszystkie · {sorted.length}</Button>
            <Button size="sm" variant={filter === "in" ? "default" : "outline"} onClick={() => setFilter("in")}>Wpływy</Button>
            <Button size="sm" variant={filter === "out" ? "default" : "outline"} onClick={() => setFilter("out")}>Wydatki</Button>
          </div>
        </section>
      )}

      {sorted.length === 0 ? (
        <EmptyState
          icon={Wallet}
          title="Brak transakcji"
          description="Dodaj pierwszą wpłatę, aby zobaczyć saldo. Aplikacja nie zakłada żadnej kwoty startowej."
          action={
            <Button onClick={() => setOpen(true)}>
              <Plus /> Dodaj wpłatę
            </Button>
          }
        />
      ) : visibleSorted.length === 0 ? (
        <div className="surface-card p-5 text-sm text-muted-foreground">Nie znaleziono transakcji pasujących do wyszukiwania lub filtra.</div>
      ) : (
        <div className="grid gap-3">
          {visibleSorted.map((t) => {
            const v = signedAmount(t);
            const cn_ = couponName(t.coupon_id);
            return (
              <div key={t.id} className="surface-card transaction-row flex items-center gap-3 p-3.5 sm:p-4" data-direction={v < 0 ? "out" : "in"}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{TX_LABELS[t.transaction_type] ?? t.transaction_type}</span><span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">{t.transaction_type === "return" ? "Automatyczna wypłata" : t.transaction_type === "stake" ? "Stawka" : "Rejestr"}</span></div>
                  <div className="truncate text-xs text-muted-foreground">
                    {fmtDateTime(t.occurred_at)}
                    {cn_ ? ` · ${cn_}` : ""}
                    {t.note ? ` · ${t.note}` : ""}
                  </div>
                </div>
                <div className={cn("num text-right font-semibold", v < 0 ? "text-destructive" : "text-success")}>
                  {v > 0 ? "+" : ""}
                  {fmtMoney(v)}
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Edytuj transakcję"
                  onClick={() => {
                    setEdit(t);
                    setOpen(true);
                  }}
                >
                  <Pencil />
                </Button>
                <ConfirmDelete title="Usunąć transakcję?" onConfirm={() => del.mutate(t.id)} />
              </div>
            );
          })}
        </div>
      )}
      <TransactionForm open={open} onOpenChange={setOpen} tx={edit} coupons={coupons} />
    </div>
  );
}
