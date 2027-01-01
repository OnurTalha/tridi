import { useMemo } from 'react';
import { useApi } from '../lib/useApi.ts';
import { PrinterCard } from './PrinterCard.tsx';
import { IconInfo } from './icons.tsx';
import type { MakerInfo, PrinterWithAvailability } from '../../../shared/types.ts';

/** Printers under the Maker they belong to, in the order they came. */
export function byMaker(printers: PrinterWithAvailability[]): { maker: MakerInfo; printers: PrinterWithAvailability[] }[] {
  const groups = new Map<number, { maker: MakerInfo; printers: PrinterWithAvailability[] }>();
  for (const p of printers) {
    const g = groups.get(p.maker.id);
    if (g) g.printers.push(p);
    else groups.set(p.maker.id, { maker: p.maker, printers: [p] });
  }
  return [...groups.values()];
}

/** Every Maker with a printer. */
export function useMakers(enabled = true): MakerInfo[] {
  const { data } = useApi<PrinterWithAvailability[]>(enabled ? '/printers' : null);
  return useMemo(() => byMaker(data ?? []).map((g) => g.maker), [data]);
}

/** What people who want a print see: each Maker with their note and their printers. */
export function MakerPrinters({ printers, heading: Heading, showQueue }: { printers: PrinterWithAvailability[]; heading: 'h2' | 'h3'; showQueue?: boolean }) {
  return (
    <div className="stack-lg">
      {byMaker(printers).map(({ maker, printers: theirs }) => (
        <section key={maker.id}>
          <Heading className="maker-head">{maker.name}</Heading>
          {maker.note && (
            <p className="maker-note">
              <IconInfo />
              <span>{maker.note}</span>
            </p>
          )}
          <div className="grid grid-cards">
            {theirs.map((p) => (
              <PrinterCard key={p.id} printer={p} showQueue={showQueue} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
