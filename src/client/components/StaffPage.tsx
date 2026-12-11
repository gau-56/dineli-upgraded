import { useEffect, useState } from 'react';
import { Edit3, ExternalLink, Plus, Shield, UserCheck, UserX, X } from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import type { StaffRole } from '../types.ts';

interface StaffMember {
  id: number;
  name: string;
  email: string;
  role: StaffRole;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

interface ActivityLog {
  id: number;
  actorName: string;
  actorRole: string;
  action: string;
  details: string;
  createdAt: string;
}

export function StaffPage({
  selectedBranchId,
  cafeSlug,
  currentUserRole,
}: {
  selectedBranchId: number;
  cafeSlug: string;
  currentUserRole: StaffRole;
}) {
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'manager' | 'kitchen' | 'waiter'>('kitchen');
  const [editing, setEditing] = useState<StaffMember | null>(null);

  async function loadStaff() {
    setLoading(true);
    try {
      const res = await authFetch(`/api/staff?cafeId=${selectedBranchId}`);
      const json = await res.json();
      if (res.ok) {
        setStaff(json.staff ?? []);
        setLogs(json.activityLogs ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadStaff();
  }, [selectedBranchId]);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const res = await authFetch('/api/staff', {
      method: 'POST',
      body: JSON.stringify({ cafeId: selectedBranchId, name, email, password, role }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || 'Failed to add staff member.');
      return;
    }
    setName('');
    setEmail('');
    setPassword('');
    await loadStaff();
  }

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setError('');
    const res = await authFetch(`/api/staff/${editing.id}`, {
      method: 'PUT',
      body: JSON.stringify({ name: editing.name, role: editing.role }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || 'Failed to update staff.');
      return;
    }
    setEditing(null);
    await loadStaff();
  }

  async function handleToggle(member: StaffMember) {
    setError('');
    const res = await authFetch(`/api/staff/${member.id}/toggle`, { method: 'PATCH' });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || 'Failed to toggle staff account.');
      return;
    }
    await loadStaff();
  }

  const assignableRoles =
    currentUserRole === 'owner'
      ? (['manager', 'kitchen', 'waiter'] as const)
      : (['kitchen', 'waiter'] as const);

  return (
    <div className="space-y-6">
      <div className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-[0.2em] text-gold font-semibold">
            Team &amp; Permissions
          </div>
          <h1 className="font-serif text-2xl font-semibold text-espresso mt-1">
            Staff Management &amp; RBAC
          </h1>
          <p className="text-xs text-roast mt-1">
            Enforced server-side across Owner, Manager, Kitchen Staff, and Waiter roles.
          </p>
        </div>

        <a
          href={`/cafe/${encodeURIComponent(cafeSlug)}/staff/login`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 rounded-xl border border-beige bg-ivory px-4 py-2 text-xs font-semibold text-espresso hover:bg-cream self-start"
        >
          <ExternalLink className="w-3.5 h-3.5" /> Open Staff KDS Login
        </a>
      </div>

      {/* Role Matrix */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[
          { role: 'Owner', scope: 'All branches, billing, staff, exports, AI & kitchen' },
          { role: 'Manager', scope: 'Branch analytics, menu, QR tables, kitchen, staff' },
          { role: 'Kitchen Staff', scope: 'Live kitchen display, ticket status & menu toggle' },
          { role: 'Waiter', scope: 'Table orders overview & mark ready orders as served' },
        ].map((r) => (
          <div key={r.role} className="bg-cream/65 border border-beige rounded-2xl p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-espresso">
              <Shield className="w-3.5 h-3.5 text-gold" /> {r.role}
            </div>
            <p className="text-xs text-roast mt-1.5">{r.scope}</p>
          </div>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900">
          {error}
        </div>
      )}

      {/* Add Staff Form */}
      <form
        onSubmit={handleAdd}
        className="bg-[#FFFDF9] border border-beige rounded-2xl p-6 grid grid-cols-1 md:grid-cols-5 gap-3 items-end"
      >
        <div>
          <label className="block text-xs font-semibold text-chocolate mb-1">Full Name</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Staff member name"
            className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none focus:border-gold"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-chocolate mb-1">Email</label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="barista@cafe.in"
            className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none focus:border-gold"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-chocolate mb-1">
            Password (8+ chars)
          </label>
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimum 8 chars"
            className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none focus:border-gold"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-chocolate mb-1">Role</label>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as 'manager' | 'kitchen' | 'waiter')}
            className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-xs outline-none"
          >
            {assignableRoles.map((r) => (
              <option key={r} value={r}>
                {r.charAt(0).toUpperCase() + r.slice(1)}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-espresso text-ivory py-2.5 px-4 text-xs font-semibold hover:bg-chocolate transition"
        >
          <Plus className="w-4 h-4" /> Add Staff
        </button>
      </form>

      {/* Staff Directory + Activity Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-[#FFFDF9] border border-beige rounded-2xl p-6">
          <h2 className="font-serif text-lg font-semibold text-espresso mb-4">Branch Roster</h2>
          {loading ? (
            <div className="h-40 bg-cream rounded-xl animate-pulse" />
          ) : (
            <div className="divide-y divide-beige">
              {staff.map((m) => (
                <div key={m.id} className="py-3.5 flex items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm text-espresso">{m.name}</span>
                      <span className="rounded-md bg-cream border border-beige px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-espresso">
                        {m.role}
                      </span>
                      {!m.isActive && (
                        <span className="rounded-md bg-red-100 text-red-900 px-2 py-0.5 text-[10px] font-semibold">
                          Inactive
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-roast mt-0.5">{m.email}</div>
                  </div>

                  {m.role !== 'owner' && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditing(m)}
                        className="p-1.5 rounded-lg border border-beige hover:bg-cream"
                        title="Edit role or name"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggle(m)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                          m.isActive
                            ? 'border-beige text-roast hover:bg-red-50 hover:text-red-900'
                            : 'border-emerald-800/30 bg-emerald-950/10 text-emerald-900'
                        }`}
                      >
                        {m.isActive ? (
                          <>
                            <UserX className="w-3.5 h-3.5" /> Deactivate
                          </>
                        ) : (
                          <>
                            <UserCheck className="w-3.5 h-3.5" /> Activate
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-[#FFFDF9] border border-beige rounded-2xl p-6">
          <h2 className="font-serif text-lg font-semibold text-espresso mb-4">Staff Activity</h2>
          {logs.length === 0 ? (
            <p className="text-xs text-roast py-8 text-center">No staff actions logged yet.</p>
          ) : (
            <div className="space-y-3.5 max-h-96 overflow-y-auto pr-1">
              {logs.map((l) => (
                <div key={l.id} className="text-xs border-b border-beige/60 pb-2.5">
                  <div className="flex justify-between">
                    <span className="font-semibold text-espresso">
                      {l.actorName} ({l.actorRole})
                    </span>
                    <span className="text-[11px] text-roast tabular-nums">
                      {new Date(l.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <div className="text-chocolate mt-0.5">{l.details}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Edit Staff Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-espresso/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleUpdate}
            className="bg-[#FFFDF9] border border-beige rounded-2xl max-w-sm w-full p-6 space-y-4"
          >
            <div className="flex justify-between items-center">
              <h3 className="font-serif text-lg font-semibold text-espresso">Edit Staff Member</h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1 rounded-lg hover:bg-cream"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-chocolate mb-1">Name</label>
              <input
                type="text"
                required
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-chocolate mb-1">Role</label>
              <select
                value={editing.role}
                onChange={(e) => setEditing({ ...editing, role: e.target.value as StaffRole })}
                className="w-full rounded-xl border border-beige bg-ivory px-3 py-2 text-sm"
              >
                {assignableRoles.map((r) => (
                  <option key={r} value={r}>
                    {r.charAt(0).toUpperCase() + r.slice(1)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-xl border border-beige px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-espresso text-ivory px-4 py-2 text-xs font-semibold"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
