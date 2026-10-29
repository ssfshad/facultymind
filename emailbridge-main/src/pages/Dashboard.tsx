import { useAuth } from "@/hooks/useAuth";
import { useEmails } from "@/hooks/useEmails";
import { useGmailWatch } from "@/hooks/useGmailWatch";
import { useGmailConnect } from "@/hooks/useGmailConnect";
import { useProfile } from "@/hooks/useProfile";
import { useAdmin } from "@/hooks/useAdmin";
import { useCredits } from "@/hooks/useCredits";
import { Navigate, Link } from "react-router-dom";
import CreditsBadge, { CreditsBadgeRef } from "@/components/dashboard/CreditsBadge";
import PromoCodeManager from "@/components/dashboard/PromoCodeManager";
import TelegramSetup from "@/components/dashboard/TelegramSetup";
import AccountSection from "@/components/dashboard/AccountSection";
import { useState, useRef, useCallback, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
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
import { supabase } from "@/integrations/supabase/client";
import {
  LogOut,
  Mail,
  CheckCircle,
  Bell,
  BellOff,
  RefreshCw,
  Clock,
  User as UserIcon,
  Zap,
  AlertTriangle,
  Info,
  VolumeX,
  Trash2,
  MessageCircle,
  Shield,
} from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { formatDistanceToNow } from "date-fns";

const getCategoryConfig = (category: string | null) => {
  switch (category) {
    case "URGENT":
      return {
        variant: "destructive" as const,
        className: "",
        icon: <AlertTriangle className="h-3 w-3" />,
      };
    case "IMPORTANT":
      return {
        variant: "default" as const,
        className: "",
        icon: <Zap className="h-3 w-3" />,
      };
    case "FYI":
      return {
        variant: "secondary" as const,
        className: "",
        icon: <Info className="h-3 w-3" />,
      };
    case "NOISE":
      return {
        variant: "outline" as const,
        className: "opacity-60",
        icon: <VolumeX className="h-3 w-3" />,
      };
    default:
      return {
        variant: "secondary" as const,
        className: "",
        icon: null,
      };
  }
};

const Dashboard = () => {
  const { user, loading, signOut } = useAuth();
  const { emails, loading: emailsLoading, refetch } = useEmails();
  const { setupWatch, loading: watchLoading, watchActive, checked: watchChecked } = useGmailWatch();
  const { connectGmail, connected: gmailConnected, loading: connectLoading, error: connectError } = useGmailConnect();
  const { telegramChatId, digestPrefs, saving: savingTelegram, saveTelegramChatId, saveDigestPrefs } = useProfile();
  const { isAdmin } = useAdmin();
  const { credits } = useCredits();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{ id: string; subject: string } | null>(null);
  const creditsBadgeRef = useRef<CreditsBadgeRef>(null);
  const handleCreditsChange = useCallback(() => {
    creditsBadgeRef.current?.refetch();
  }, []);

  // Auto-activate Gmail watch when connected and not yet watching
  useEffect(() => {
    if (gmailConnected && watchChecked && !watchActive && !watchLoading) {
      setupWatch();
    }
  }, [gmailConnected, watchChecked, watchActive, watchLoading, setupWatch]);


  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!user) return <Navigate to="/" replace />;

  const meta = user.user_metadata;
  const initials = (meta?.full_name || user.email || "U")
    .split(" ")
    .map((s: string) => s[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const handleDeleteEmail = async (emailId: string) => {
    setDeletingId(emailId);
    const { error } = await supabase
      .from("emails")
      .delete()
      .eq("id", emailId);
    setDeletingId(null);
    setDeleteConfirm(null);
    if (error) {
      toast.error("Failed to delete email");
      console.error("Delete error:", error);
    } else {
      toast.success("Email deleted");
      refetch();
    }
  };

  const handleSaveTelegram = async (chatId: string) => {
    const success = await saveTelegramChatId(chatId);
    if (success) {
      toast.success("Telegram linked!");
      return true;
    } else {
      toast.error("Failed to save Telegram Chat ID");
      return false;
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="flex items-center justify-between border-b border-border px-6 py-4">
        <h1 className="text-xl font-bold text-foreground">
          Email<span className="text-primary">Bridge</span>
        </h1>
        <div className="flex items-center gap-3">
          <CreditsBadge ref={creditsBadgeRef} />
          {isAdmin && (
            <Button variant="outline" size="sm" asChild>
              <Link to="/admin">
                <Shield className="mr-1.5 h-4 w-4" />
                Admin
              </Link>
            </Button>
          )}
          <ThemeToggle />
          <Button variant="ghost" size="sm" onClick={signOut}>
            <LogOut className="mr-2 h-4 w-4" />
            Sign out
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-10">
        {/* User Profile Card */}
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-3">
              <Avatar className="h-12 w-12">
                <AvatarImage src={meta?.avatar_url} />
                <AvatarFallback>{initials}</AvatarFallback>
              </Avatar>
              <div className="flex-1">
                <div className="text-lg">{meta?.full_name || "User"}</div>
                <div className="text-sm font-normal text-muted-foreground">
                  {user.email}
                </div>
              </div>
              <div className="flex flex-col gap-1 items-end">
                <Badge className="gap-1.5" variant={gmailConnected ? (watchActive ? "default" : "secondary") : "outline"}>
                  {watchActive ? (
                    <>
                      <Bell className="h-3.5 w-3.5" />
                      Watching Gmail
                    </>
                  ) : gmailConnected ? (
                    <>
                      <CheckCircle className="h-3.5 w-3.5" />
                      {watchLoading ? "Setting up..." : "Gmail Connected"}
                    </>
                  ) : (
                    <>
                      <Mail className="h-3.5 w-3.5" />
                      Gmail Not Connected
                    </>
                  )}
                </Badge>
                <Badge className="gap-1.5" variant={telegramChatId ? "default" : "outline"}>
                  <MessageCircle className="h-3.5 w-3.5" />
                  {telegramChatId ? "Telegram Linked" : "Telegram Not Linked"}
                </Badge>
              </div>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Gmail Connection */}
            {!gmailConnected && connectLoading && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <RefreshCw className="h-4 w-4 animate-spin" />
                Connecting your Gmail account...
              </div>
            )}
            {!gmailConnected && !connectLoading && (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">
                  Gmail access is needed to sync your emails. Click below if you weren't redirected automatically.
                </p>
                <Button onClick={connectGmail} disabled={connectLoading}>
                  <Mail className="mr-2 h-4 w-4" />
                  Grant Gmail Access
                </Button>
                {connectError && <p className="text-sm text-destructive">{connectError}</p>}
              </div>
            )}

            {/* Telegram Linking */}
            <TelegramSetup
              telegramChatId={telegramChatId}
              saving={savingTelegram}
              onSave={handleSaveTelegram}
              digestPrefs={digestPrefs}
              onSaveDigest={async (prefs) => {
                const success = await saveDigestPrefs(prefs);
                if (success) toast.success("Digest settings saved");
                else toast.error("Failed to save digest settings");
                return success;
              }}
            />
          </CardContent>
        </Card>

        {/* Credits depleted banner */}
        {credits && credits.credits_remaining <= 0 && (
          <Card className="mb-6 border-destructive/50 bg-destructive/5">
            <CardContent className="flex flex-col items-center justify-center py-8 text-center">
              <AlertTriangle className="mb-3 h-10 w-10 text-destructive" />
              <div className="font-semibold text-foreground">Your credits have run out</div>
              <p className="mt-2 max-w-md text-sm text-muted-foreground">
                You've used all your available credits. New emails won't be processed until you upgrade your plan or redeem a promo code.
              </p>
              <div className="mt-4 flex gap-3">
                <Button variant="default" size="sm" asChild>
                  <a href="https://www.facebook.com/ssfshad/" target="_blank" rel="noopener noreferrer">
                    <MessageCircle className="mr-1.5 h-4 w-4" />
                    Contact to Upgrade
                  </a>
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Plan & Account */}
        <AccountSection
          userEmail={user.email || ""}
          userName={meta?.full_name || "User"}
          onSignOut={signOut}
        />

        {/* Promo Codes */}
        <PromoCodeManager onCreditsChange={handleCreditsChange} />

        {/* Email Queue */}
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-foreground">
            <Mail className="mr-2 inline h-5 w-5" />
            Inbox
          </h2>
          <Button variant="ghost" size="sm" onClick={refetch} disabled={emailsLoading}>
            <RefreshCw className={`mr-2 h-4 w-4 ${emailsLoading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>

        {emailsLoading && emails.length === 0 ? (
          <Card>
            <CardContent className="flex items-center justify-center py-12">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
              <span className="ml-3 text-muted-foreground">Loading emails...</span>
            </CardContent>
          </Card>
        ) : emails.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center justify-center py-12 text-center">
              <BellOff className="mb-3 h-10 w-10 text-muted-foreground/50" />
              <div className="font-medium text-foreground">No emails yet</div>
              <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                {watchActive
                  ? "New emails will appear here in real-time as they arrive in your Gmail inbox."
                  : "Enable real-time notifications above, then new emails will appear here automatically."}
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-2">
            {emails.map((email) => {
              const categoryConfig = getCategoryConfig(email.ai_category);
              return (
                <Card
                  key={email.id}
                  className={`transition-colors ${
                    email.ai_category === "URGENT"
                      ? "border-destructive/40 bg-destructive/5"
                      : !email.is_read
                      ? "border-primary/30 bg-primary/5"
                      : ""
                  }`}
                >
                  <CardContent className="p-4">
                    <div className="flex items-start gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted">
                        <UserIcon className="h-4 w-4 text-muted-foreground" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className={`truncate text-sm ${!email.is_read ? "font-semibold text-foreground" : "text-foreground"}`}>
                              {email.from_name || email.from_email}
                            </span>
                            {email.ai_category && (
                              <Badge
                                variant={categoryConfig.variant}
                                className={`shrink-0 gap-1 text-[10px] px-1.5 py-0 ${categoryConfig.className}`}
                              >
                                {categoryConfig.icon}
                                {email.ai_category}
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {email.received_at && (
                              <span className="text-xs text-muted-foreground">
                                <Clock className="mr-1 inline h-3 w-3" />
                                {formatDistanceToNow(new Date(email.received_at), { addSuffix: true })}
                              </span>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                              onClick={() => setDeleteConfirm({ id: email.id, subject: email.subject || "(no subject)" })}
                              disabled={deletingId === email.id}
                            >
                              <Trash2 className={`h-3.5 w-3.5 ${deletingId === email.id ? "animate-spin" : ""}`} />
                            </Button>
                          </div>
                        </div>
                        <div className={`truncate text-sm ${!email.is_read ? "font-medium text-foreground" : "text-muted-foreground"}`}>
                          {email.subject || "(no subject)"}
                        </div>
                        {email.ai_summary ? (
                          <p className="mt-1 text-xs text-muted-foreground line-clamp-2">
                            ✨ {email.ai_summary}
                          </p>
                        ) : email.snippet ? (
                          <p className="mt-1 truncate text-xs text-muted-foreground">
                            {email.snippet}
                          </p>
                        ) : null}
                        {email.labels && email.labels.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1">
                            {email.labels
                              .filter((l) => !["UNREAD", "INBOX"].includes(l))
                              .slice(0, 3)
                              .map((label) => (
                                <Badge key={label} variant="secondary" className="text-xs">
                                  {label.replace("CATEGORY_", "").toLowerCase()}
                                </Badge>
                              ))}
                          </div>
                        )}
                      </div>
                      {!email.is_read && (
                        <div className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </main>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={!!deleteConfirm} onOpenChange={(open) => !open && setDeleteConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this email?</AlertDialogTitle>
            <AlertDialogDescription>
              "{deleteConfirm?.subject}" will be permanently removed from your inbox. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteConfirm && handleDeleteEmail(deleteConfirm.id)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default Dashboard;
