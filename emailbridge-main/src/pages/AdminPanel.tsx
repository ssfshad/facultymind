import { useEffect, useState, useCallback } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useAdmin } from "@/hooks/useAdmin";
import { usePromoCodes } from "@/hooks/usePromoCodes";
import { Navigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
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
import { toast } from "sonner";
import { ThemeToggle } from "@/components/ThemeToggle";
import {
  Users,
  Gift,
  Shield,
  Ban,
  Trash2,
  Plus,
  Copy,
  ArrowLeft,
  Zap,
  RefreshCw,
  CheckCircle,
  Search,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";

const AdminPanel = () => {
  const { user, loading: authLoading } = useAuth();
  const {
    isAdmin,
    loading: adminLoading,
    fetchAllUsers,
    fetchAllPromoCodes,
    banUser,
    updateUserCredits,
    deleteUser,
  } = useAdmin();
  const { generateCode } = usePromoCodes();

  const [tab, setTab] = useState<"users" | "promos">("users");
  const [users, setUsers] = useState<any[]>([]);
  
  const [promos, setPromos] = useState<any[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [creditsAmount, setCreditsAmount] = useState("50");
  const [confirmAction, setConfirmAction] = useState<{
    type: "ban" | "unban" | "delete";
    userId: string;
    name: string;
  } | null>(null);

  const refreshData = useCallback(async () => {
    setLoadingData(true);
    const [u, p] = await Promise.all([
      fetchAllUsers(),
      fetchAllPromoCodes(),
    ]);
    setUsers(u);
    setPromos(p);
    setLoadingData(false);
  }, [fetchAllUsers, fetchAllPromoCodes]);

  useEffect(() => {
    if (isAdmin) refreshData();
  }, [isAdmin, refreshData]);

  if (authLoading || adminLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!user || !isAdmin) return <Navigate to="/dashboard" replace />;

  const handleBan = async (userId: string, ban: boolean) => {
    const success = await banUser(userId, ban);
    if (success) {
      toast.success(ban ? "User banned" : "User unbanned");
      refreshData();
    } else {
      toast.error("Failed to update user");
    }
    setConfirmAction(null);
  };

  const handleDelete = async (userId: string) => {
    const success = await deleteUser(userId);
    if (success) {
      toast.success("User data deleted");
      refreshData();
    } else {
      toast.error("Failed to delete user");
    }
    setConfirmAction(null);
  };

  const handleUpdateCredits = async (userId: string, credits: number) => {
    const success = await updateUserCredits(userId, credits);
    if (success) {
      toast.success("Credits updated");
      refreshData();
    } else {
      toast.error("Failed to update credits");
    }
  };

  const handleGeneratePromo = async () => {
    const amount = parseInt(creditsAmount) || 50;
    const code = await generateCode(amount);
    if (code) {
      toast.success(`Promo code created: ${code}`);
      refreshData();
    } else {
      toast.error("Failed to create promo code");
    }
  };

  const copyCode = (code: string) => {
    navigator.clipboard.writeText(code);
    toast.success("Copied!");
  };

  // Stats
  const totalUsers = users.length;
  const bannedUsers = users.filter((u) => u.is_banned).length;
  const totalEmailsProcessed = users.reduce((sum, u) => sum + (u.credits?.total_used || 0), 0);
  const totalCreditsRemaining = users.reduce((sum, u) => sum + (u.credits?.credits_remaining || 0), 0);

  const filteredUsers = users.filter((u) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      (u.full_name || "").toLowerCase().includes(q) ||
      (u.user_id || "").toLowerCase().includes(q)
    );
  });


  return (
    <div className="min-h-screen bg-background">
      <header className="flex items-center justify-between border-b border-border px-6 py-4">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" asChild>
            <a href="/dashboard">
              <ArrowLeft className="mr-1 h-4 w-4" />
              Dashboard
            </a>
          </Button>
          <h1 className="text-xl font-bold text-foreground">
            <Shield className="mr-2 inline h-5 w-5 text-primary" />
            Admin Panel
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={refreshData} disabled={loadingData}>
            <RefreshCw className={`mr-1 h-4 w-4 ${loadingData ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8">
        {/* Stats */}
        <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Card>
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-foreground">{totalUsers}</div>
              <p className="text-xs text-muted-foreground">Total Users</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-foreground">{totalEmailsProcessed}</div>
              <p className="text-xs text-muted-foreground">Emails Processed</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-foreground">{totalCreditsRemaining}</div>
              <p className="text-xs text-muted-foreground">Credits Remaining</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-foreground">{bannedUsers}</div>
              <p className="text-xs text-muted-foreground">Banned Users</p>
            </CardContent>
          </Card>
        </div>

        {/* Tabs */}
        <div className="mb-4 flex gap-2">
          {([
            { key: "users", label: "Users", icon: Users },
            { key: "promos", label: "Promo Codes", icon: Gift },
          ] as const).map(({ key, label, icon: Icon }) => (
            <Button
              key={key}
              variant={tab === key ? "default" : "outline"}
              size="sm"
              onClick={() => setTab(key)}
            >
              <Icon className="mr-1.5 h-4 w-4" />
              {label}
            </Button>
          ))}
        </div>

        {/* Search */}
        <div className="mb-4 relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder={tab === "users" ? "Search by name or ID..." : "Search codes..."}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
          />
        </div>

        {/* Users Tab */}
        {tab === "users" && (
          <div className="space-y-2">
            {filteredUsers.map((u) => (
              <Card key={u.user_id}>
                <CardContent className="flex items-center justify-between p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-foreground truncate">
                        {u.full_name || "Anonymous"}
                      </span>
                      {u.is_banned && (
                        <Badge variant="destructive" className="text-[10px]">Banned</Badge>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
                      <span>ID: {u.user_id.slice(0, 8)}...</span>
                      <span>Joined {formatDistanceToNow(new Date(u.created_at), { addSuffix: true })}</span>
                      {u.credits && (
                        <>
                          <span className="flex items-center gap-1">
                            <Zap className="h-3 w-3" />
                            {u.credits.credits_remaining} credits
                          </span>
                          <span>{u.credits.total_used} used</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {/* Quick credit update */}
                    <Input
                      type="number"
                      min={0}
                      defaultValue={u.credits?.credits_remaining || 0}
                      className="w-20 h-8 text-xs"
                      onBlur={(e) => {
                        const val = parseInt(e.target.value);
                        if (!isNaN(val) && val !== u.credits?.credits_remaining) {
                          handleUpdateCredits(u.user_id, val);
                        }
                      }}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 w-8 p-0"
                      onClick={() =>
                        setConfirmAction({
                          type: u.is_banned ? "unban" : "ban",
                          userId: u.user_id,
                          name: u.full_name || "this user",
                        })
                      }
                    >
                      <Ban className={`h-4 w-4 ${u.is_banned ? "text-primary" : "text-muted-foreground"}`} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                      onClick={() =>
                        setConfirmAction({
                          type: "delete",
                          userId: u.user_id,
                          name: u.full_name || "this user",
                        })
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
            {filteredUsers.length === 0 && (
              <p className="text-center text-sm text-muted-foreground py-8">No users found</p>
            )}
          </div>
        )}


        {/* Promos Tab */}
        {tab === "promos" && (
          <div className="space-y-4">
            {/* Generate New */}
            <Card>
              <CardContent className="flex items-center gap-3 p-4">
                <Input
                  type="number"
                  min={1}
                  max={5000}
                  value={creditsAmount}
                  onChange={(e) => setCreditsAmount(e.target.value)}
                  className="w-24"
                  placeholder="Credits"
                />
                <Button onClick={handleGeneratePromo} size="sm">
                  <Plus className="mr-1 h-4 w-4" />
                  Create Promo Code
                </Button>
              </CardContent>
            </Card>

            {/* List */}
            <div className="space-y-1.5">
              {promos.map((p) => (
                <Card key={p.id}>
                  <CardContent className="flex items-center justify-between p-3">
                    <div className="flex items-center gap-3">
                      <code className="rounded bg-muted px-2 py-0.5 font-mono text-sm">{p.code}</code>
                      <span className="text-xs text-muted-foreground">{p.credits_granted} credits</span>
                      <span className="text-xs text-muted-foreground">
                        {formatDistanceToNow(new Date(p.created_at), { addSuffix: true })}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {p.redeemed_by ? (
                        <Badge variant="secondary" className="text-[10px] gap-1">
                          <CheckCircle className="h-3 w-3" />
                          Redeemed
                        </Badge>
                      ) : (
                        <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => copyCode(p.code)}>
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
              {promos.length === 0 && (
                <p className="text-center text-sm text-muted-foreground py-8">No promo codes yet</p>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Confirm Dialog */}
      <AlertDialog open={!!confirmAction} onOpenChange={(open) => !open && setConfirmAction(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmAction?.type === "delete"
                ? "Delete user data?"
                : confirmAction?.type === "ban"
                ? "Ban this user?"
                : "Unban this user?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmAction?.type === "delete"
                ? `All data for "${confirmAction.name}" will be permanently deleted.`
                : confirmAction?.type === "ban"
                ? `"${confirmAction?.name}" will be blocked from using EmailBridge.`
                : `"${confirmAction?.name}" will regain access to EmailBridge.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!confirmAction) return;
                if (confirmAction.type === "delete") {
                  handleDelete(confirmAction.userId);
                } else {
                  handleBan(confirmAction.userId, confirmAction.type === "ban");
                }
              }}
              className={confirmAction?.type === "delete" ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : ""}
            >
              {confirmAction?.type === "delete" ? "Delete" : confirmAction?.type === "ban" ? "Ban" : "Unban"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default AdminPanel;
