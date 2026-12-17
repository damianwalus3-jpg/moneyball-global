import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/app/ui-bits";
import { saveD1BankrollTransaction } from "@/lib/d1-api";
import { TX_LABELS } from "@/lib/domain";
import { parseDecimal } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import { brusselsInputToISO, isoToBrusselsInput, nowBrusselsInput } from "@/lib/time";
import type { BankrollTransaction, Coupon, TransactionType } from "@/lib/types";

const NONE = "__none__";

function FormDialog({
  open,
  onOpenChange,
  title,
  onSubmit,
  pending,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  onSubmit: () => void;
  pending: boolean;
  children: React.ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto bg-card">
        <DialogHeader><DialogTitle className="font-display text-2xl uppercase">{title}</DialogTitle></DialogHeader>
        <form onSubmit={(event) => { event.preventDefault(); onSubmit(); }} className="grid gap-4">
          {children}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Anuluj</Button>
            <Button type="submit" disabled={pending}>{pending ? "Zapisywanie…" : "Zapisz"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TransactionForm({ open, onOpenChange, tx, coupons = [] }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tx?: BankrollTransaction | null;
  coupons?: Coupon[];
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ when: "", transaction_type: "deposit" as TransactionType, amount: "", note: "", coupon_id: NONE });
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!open) return;
    setErrors({});
    setForm({
      when: isoToBrusselsInput(tx?.occurred_at) || nowBrusselsInput(),
      transaction_type: tx?.transaction_type ?? "deposit",
      amount: tx ? String(tx.amount) : "",
      note: tx?.note ?? "",
      coupon_id: tx?.coupon_id ?? NONE,
    });
  }, [open, tx]);
  const amount = parseDecimal(form.amount);
  const save = useAction(async () => {
    const row = {
      occurred_at: brusselsInputToISO(form.when),
      transaction_type: form.transaction_type,
      amount: form.transaction_type === "adjustment" ? amount : Math.abs(amount ?? 0),
      balance_after: null,
      coupon_id: form.coupon_id === NONE ? null : form.coupon_id,
      note: form.note.trim() || null,
    };
    await saveD1BankrollTransaction({
      ...(tx ? { id: tx.id } : {}),
      ...row,
      occurred_at: row.occurred_at!,
      amount: Number(row.amount),
    });
    await queryClient.invalidateQueries({ queryKey: ["d1-bankroll"] });
  }, { success: "Zapisano transakcję i przeliczono saldo", onDone: () => onOpenChange(false) });
  function submit() {
    const next: Record<string, string> = {};
    if (!brusselsInputToISO(form.when)) next["when"] = "Podaj datę.";
    if (amount == null || amount === 0) next["amount"] = "Podaj kwotę różną od zera.";
    else if (form.transaction_type !== "adjustment" && amount < 0) next["amount"] = "Kwota dodatnia — kierunek wynika z typu.";
    setErrors(next);
    if (!Object.keys(next).length) save.mutate(undefined);
  }
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={tx ? "Edytuj transakcję" : "Nowa transakcja"} pending={save.isPending} onSubmit={submit}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Typ">
          <Select value={form.transaction_type} onValueChange={(value) => setForm({ ...form, transaction_type: value as TransactionType })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(TX_LABELS).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
        <Field label="Kwota" error={errors["amount"]} hint={form.transaction_type === "adjustment" ? "Może być ujemna" : "Wpisz kwotę dodatnią"}>
          <Input inputMode="decimal" className="num" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} />
        </Field>
        <Field label="Data (Bruksela)" error={errors["when"]}><Input type="datetime-local" value={form.when} onChange={(event) => setForm({ ...form, when: event.target.value })} /></Field>
        <Field label="Powiązany kupon">
          <Select value={form.coupon_id} onValueChange={(value) => setForm({ ...form, coupon_id: value })}>
            <SelectTrigger><SelectValue placeholder="Bez kuponu" /></SelectTrigger>
            <SelectContent><SelectItem value={NONE}>Bez kuponu</SelectItem>{coupons.map((coupon) => <SelectItem key={coupon.id} value={coupon.id}>{coupon.name}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
      </div>
      <Field label="Notatka"><Input value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} /></Field>
    </FormDialog>
  );
}
