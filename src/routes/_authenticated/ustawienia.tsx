import { createFileRoute } from "@tanstack/react-router";
import { Database, Download, Smartphone, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, PageHeader } from "@/components/app/ui-bits";
import { buildBackup, downloadFile, importTableCsv, restoreBackup, stamp, toCsv, validateBackup } from "@/lib/backup";
import { readPrefs, savePrefs } from "@/lib/prefs";
import { canInstall, isStandalone, promptInstall, subscribeInstall } from "@/lib/install";
import { useAction } from "@/lib/use-action";
import { fetchD1Health, fetchD1TableRows, type D1HealthResponse } from "@/lib/d1-api";
import { TABLE_LABELS, TABLES_IN_ORDER, type TableName } from "@/lib/types";

export const Route = createFileRoute("/_authenticated/ustawienia")({
  head: () => ({
    meta: [
      { title: "Ustawienia — MONEYBALL GLOBAL 2.0" },
      { name: "description", content: "Diagnostyka Cloudflare D1, kopie zapasowe i import/eksport CSV/JSON." },
      { property: "og:title", content: "Ustawienia — MONEYBALL GLOBAL 2.0" },
      { property: "og:description", content: "Diagnostyka, kopia zapasowa i import/eksport danych." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Ustawienia,
});

function Ustawienia() {
  const [currency, setCurrency] = useState("");
  const [report, setReport] = useState<D1HealthResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [installable, setInstallable] = useState(false);
  const [standalone, setStandalone] = useState(false);
  const [csvTable, setCsvTable] = useState<TableName>("matches");

  useEffect(() => {
    setCurrency(readPrefs().currency);
    setStandalone(isStandalone());
    setInstallable(canInstall());
    return subscribeInstall(() => setInstallable(canInstall()));
  }, []);

  async function check() {
    setChecking(true);
    try {
      const result = await fetchD1Health();
      setReport(result);
      const databasesReady = Object.keys(result.databases ?? {}).length === 4 &&
        Object.values(result.databases ?? {}).every((database) => database.ready);
      if (result.ok && result.schema_ready && result.auth_crypto_ready && databasesReady) {
        toast.success("Diagnostyka czterech baz D1 zakończona.");
      } else {
        toast.error("Co najmniej jedna kontrola D1 wymaga uwagi.");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Błąd diagnostyki D1.");
    } finally {
      setChecking(false);
    }
  }

  const restore = useAction(async (file: File) => restoreBackup(JSON.parse(await file.text())), {
    success: (counts) => "Przywrócono: " + (Object.entries(counts).map(([key, value]) => key + " " + value).join(", ") || "0"),
  });

  async function handleRestoreFile(file: File) {
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const preview = validateBackup(parsed);
      const entries = Object.entries(preview.counts).filter(([, count]) => (count ?? 0) > 0);
      const total = entries.reduce((sum, [, count]) => sum + (count ?? 0), 0);
      const summary = entries.map(([table, count]) =>
        (table === "tracker_source_audit" ? "Audyt klasyfikacji" : TABLE_LABELS[table as TableName]) + ": " + count,
      ).join("\\n");
      const confirmed = window.confirm(
        "Kopia zawiera " + total + " rekordów w " + entries.length + " tabelach.\\n\\n" +
        summary + "\\n\\nPrzywracanie dopisze tylko rekordy o nieistniejących identyfikatorach. " +
        "Istniejące rekordy nie zostaną nadpisane. Kontynuować?",
      );
      if (confirmed) restore.mutate(file);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Nie udało się sprawdzić kopii zapasowej.");
    }
  }

  const importCsv = useAction(async (file: File) => importTableCsv(csvTable, await file.text()), {
    success: (count) => "Dodano " + count + " nowych wierszy do " + TABLE_LABELS[csvTable],
  });

  async function exportCsv() {
    try {
      const rows = await fetchD1TableRows(csvTable);
      downloadFile(csvTable + "-" + stamp() + ".csv", toCsv(rows), "text/csv");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Nie udało się wyeksportować tabeli z D1.");
    }
  }

  async function exportJsonBackup() {
    try {
      const data = await buildBackup();
      downloadFile("moneyball-backup-" + stamp() + ".json", JSON.stringify(data, null, 2), "application/json");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Nie udało się przygotować kopii D1.");
    }
  }

  return (
    <div className="grid gap-6">
      <PageHeader title="Ustawienia" eyebrow="Cloudflare D1 · dane · aplikacja" />

      <section className="surface-card grid gap-3 p-4">
        <h2 className="text-xl font-semibold uppercase">Połączenie z bazą</h2>
        <div className="text-sm text-muted-foreground">
          <div>Backend: <b className="text-foreground">Cloudflare D1</b></div>
          <div>Region: <span className="num">{report?.region ?? "—"}</span></div>
          <div>Logowanie: <b className="text-foreground">sesja D1 · e-mail i hasło</b></div>
          <p className="mt-2 text-xs">Klucz API-Football pozostaje lokalnie w przeglądarce i nie jest wyświetlany ani eksportowany w kopii bazy.</p>
        </div>
        <Field label="Waluta (wyświetlanie)" hint="Tylko etykieta, np. PLN lub EUR.">
          <Input className="max-w-40" value={currency} onChange={(event) => {
            setCurrency(event.target.value);
            savePrefs({ currency: event.target.value.trim() });
          }} />
        </Field>
      </section>

      <section className="surface-card grid gap-3 p-4">
        <div>
          <h2 className="text-xl font-semibold uppercase">Diagnostyka Cloudflare D1</h2>
          <p className="text-sm text-muted-foreground">Kontrola gotowości czterech baz, migracji schematu i mechanizmu sesji. Diagnostyka jest tylko do odczytu.</p>
        </div>
        <Button className="w-fit" onClick={check} disabled={checking}>
          <Database /> {checking ? "Sprawdzanie…" : "Sprawdź bazy D1"}
        </Button>
        {report && (
          <div className="grid gap-2 text-sm">
            <div className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap justify-between gap-2">
                <b>{report.ok && report.schema_ready && report.auth_crypto_ready && Object.keys(report.databases ?? {}).length === 4 && Object.values(report.databases ?? {}).every((database) => database.ready) ? "Cztery bazy i sesje gotowe" : "Diagnostyka wymaga uwagi"}</b>
                <span className={report.ok ? "text-success" : "text-warning"}>HTTP {report.http_status ?? "—"}</span>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">API-Football fallback w Workerze: {report.api_football_key_configured ? "skonfigurowany" : "brak (skan z przeglądarki używa klucza lokalnego)"} · Kryptografia sesji: {report.auth_crypto_ready ? "OK" : "błąd"}</div>
              <div className="mt-1 text-xs text-muted-foreground">Dane właściciela: {report.user_data_migrated ? "zweryfikowane" : "niezweryfikowane"} · Archiwum kursów: {report.provider_odds_migrated ? "zweryfikowane" : "niezweryfikowane"} · Production cutover: {report.production_cutover ? "zakończony" : "niezatwierdzony"}</div>
              {report.migration_markers && (
                <div className="mt-1 text-xs text-muted-foreground">
                  Import: core {report.migration_markers["core"] ?? "—"} · prognozy A {report.migration_markers["predictions_a"] ?? "—"} · B {report.migration_markers["predictions_b"] ?? "—"} · kursy {report.migration_markers["provider_odds"] ?? "—"}
                </div>
              )}
            </div>
            {Object.entries(report.databases ?? {}).map(([key, database]) => (
              <div key={key} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2">
                <div>
                  <div className="font-medium">{database.name || key}</div>
                  <div className="text-xs text-muted-foreground">
                    Migracje: {database.migrations_applied ?? 0}/{database.migrations_required ?? 9}
                    {database.missing_tables?.length ? " · Brak tabel: " + database.missing_tables.join(", ") : ""}
                    {database.error ? " · " + database.error : ""}
                  </div>
                </div>
                <span className={database.ready ? "text-success" : "text-destructive"}>{database.ready ? "GOTOWA" : "BŁĄD"}</span>
              </div>
            ))}
            {(!report.user_data_migrated || !report.production_cutover) && (
              <p className="text-warning text-xs">D1 nie jest jeszcze finalnym źródłem produkcyjnym. Supabase pozostaje zachowane jako zabezpieczenie do czasu pełnej weryfikacji migracji danych, tras i rollbacku.</p>
            )}
          </div>
        )}
      </section>

      <section className="surface-card grid gap-3 p-4">
        <h2 className="text-xl font-semibold uppercase">Kopia zapasowa i import/eksport</h2>
        <div className="flex flex-wrap gap-2">
          <Button onClick={exportJsonBackup} disabled={restore.isPending}>
            <Download /> Kopia JSON danych aplikacji
          </Button>
          <FileButton label="Przywróć z JSON" accept=".json,application/json" onFile={handleRestoreFile} />
        </div>
        <p className="text-xs text-muted-foreground">Kopia obejmuje tabele aplikacji (prognozy z bazy głównej i dwóch shardów predykcji) oraz audyt Trackera. Nie obejmuje technicznego cache surowych kursów provider_odds. Przywracanie dopisuje brakujące identyfikatory i nigdy nie nadpisuje istniejących rekordów.</p>
        <div className="flex flex-wrap items-center gap-2">
          <select className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={csvTable} onChange={(event) => setCsvTable(event.target.value as TableName)}>
            {TABLES_IN_ORDER.map((table) => <option key={table} value={table}>{TABLE_LABELS[table]}</option>)}
          </select>
          <Button variant="outline" onClick={exportCsv}>
            <Download /> Eksport CSV z D1
          </Button>
          <FileButton label="Import CSV do D1" accept=".csv,text/csv" onFile={(file) => importCsv.mutate(file)} />
        </div>
      </section>

      <section className="surface-card grid gap-3 p-4">
        <h2 className="text-xl font-semibold uppercase">Aplikacja na telefonie</h2>
        {standalone ? (
          <p className="text-sm text-muted-foreground">Aplikacja działa z ekranu głównego.</p>
        ) : installable ? (
          <Button className="w-fit" onClick={() => promptInstall()}><Smartphone /> Dodaj do ekranu głównego</Button>
        ) : (
          <p className="text-sm text-muted-foreground">Android (Chrome): menu ⋮ → „Dodaj do ekranu głównego” / „Zainstaluj aplikację”.</p>
        )}
      </section>
    </div>
  );
}

function FileButton({ label, accept, onFile }: { label: string; accept: string; onFile: (file: File) => void }) {
  return (
    <Button variant="outline" asChild>
      <label className="cursor-pointer">
        <Upload /> {label}
        <input type="file" accept={accept} className="hidden" onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onFile(file);
          event.target.value = "";
        }} />
      </label>
    </Button>
  );
}
