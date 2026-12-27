import { Role } from "@prisma/client";
import { requirePageSession } from "@/lib/auth";
import { db } from "@/lib/db";
import Topbar from "@/components/app/topbar";
import AdminUserList from "@/components/admin/user-list";

export const dynamic = "force-dynamic";

export default async function AdminUsers() {
  const user = await requirePageSession({ role: Role.ADMIN });
  const users = await db.user.findMany({
    select: {
      id: true,
      username: true,
      role: true,
      analyticsAudience: true,
      isActive: true,
      createdAt: true,
      lastLoginAt: true,
      lockedUntil: true,
      passwordHash: true,
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return (
    <>
      <Topbar username={user.username} />
      <main className="px-margin py-lg mx-auto max-w-7xl">
        <p className="text-label-sm text-on-surface-variant font-mono">/ ADMIN · USERS</p>
        <h1 className="font-display text-on-surface mt-2 text-[40px] leading-[1.1] font-semibold tracking-[-0.02em]">
          Users.
        </h1>
        <AdminUserList
          currentUserId={user.id}
          initial={users.map(({ passwordHash, ...u }) => ({
            hasPassword: Boolean(passwordHash),
            ...u,
            createdAt: u.createdAt.toISOString(),
            lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
            lockedUntil: u.lockedUntil?.toISOString() ?? null,
          }))}
        />
      </main>
    </>
  );
}
