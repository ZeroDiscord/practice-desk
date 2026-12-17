/**
 * DEVELOPMENT-ONLY. Lists the seeded mock accounts on the sign-in page.
 * Loaded through a dynamic import guarded by import.meta.env.DEV, so it is
 * never part of a production bundle.
 */
const MOCK_ACCOUNTS = [
  { email: 'asha@ledgerline.test', who: 'Asha Raman', role: 'Owner, Ledgerline Associates' },
  { email: 'dev@ledgerline.test', who: 'Dev Malhotra', role: 'Accountant: Juniper, Meridian' },
  { email: 'priya@ledgerline.test', who: 'Priya Nair', role: 'Accountant: no clients assigned' },
  { email: 'ops@junipertransit.test', who: 'Juniper Accounts Desk', role: 'Client user: Juniper only' },
  { email: 'owen@northbank.test', who: 'Owen Clarke', role: 'Owner, Northbank Tax Partners' },
]

const MOCK_PASSWORD = 'practice-desk-demo'

export default function DemoAccounts({ onPick }: { onPick: (email: string, password: string) => void }) {
  return (
    <div className="mt-6 border-t pt-4">
      <p className="text-[12px] font-medium text-muted-foreground">Mock demo accounts</p>
      <ul className="mt-2 grid gap-1">
        {MOCK_ACCOUNTS.map((account) => (
          <li key={account.email}>
            <button
              type="button"
              onClick={() => onPick(account.email, MOCK_PASSWORD)}
              className="pressable flex w-full cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-[12px] transition-colors duration-150 hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none"
            >
              <span className="truncate font-medium">{account.who}</span>
              <span className="shrink-0 truncate text-muted-foreground">{account.role}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
