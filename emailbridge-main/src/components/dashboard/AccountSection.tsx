import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { useCredits } from "@/hooks/useCredits";
import { Zap, MessageCircle, Trash2, ExternalLink } from "lucide-react";

const CONTACT_LINKS = {
  facebook: "https://www.facebook.com/ssfshad/",
  instagram: "https://www.instagram.com/ssfshad/",
};

const PLANS = [
  { label: "Starter", credits: 50, price: "Free" },
  { label: "Builder", credits: 200, price: "$1.99" },
  { label: "Pro", credits: 500, price: "$3.99" },
  { label: "Enterprise", credits: 2000, price: "$9.99" },
];

interface AccountSectionProps {
  userEmail: string;
  userName: string;
  onSignOut: () => void;
}

const AccountSection = ({ userEmail, userName, onSignOut }: AccountSectionProps) => {
  const { credits } = useCredits();
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Determine current plan based on total_purchased
  const currentPlan = (() => {
    if (!credits) return PLANS[0];
    const purchased = credits.total_purchased;
    if (purchased >= 2000) return PLANS[3];
    if (purchased >= 500) return PLANS[2];
    if (purchased >= 200) return PLANS[1];
    return PLANS[0];
  })();

  const handleDeleteAccount = async () => {
    setDeleting(true);
    try {
      // Delete profile and related data (cascading)
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        await supabase.from("emails").delete().eq("user_id", user.id);
        await supabase.from("profiles").delete().eq("user_id", user.id);
      }
      await supabase.auth.signOut();
      toast.success("Account data deleted. You have been signed out.");
    } catch (err) {
      console.error("Delete account error:", err);
      toast.error("Failed to delete account data");
    } finally {
      setDeleting(false);
      setShowDeleteConfirm(false);
    }
  };

  return (
    <>
      <Card className="mb-6">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Zap className="h-5 w-5 text-primary" />
            Plan & Account
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Current Plan */}
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-foreground">Current Plan</p>
              <p className="text-xs text-muted-foreground">
                {credits ? `${credits.credits_remaining} credits remaining` : "Loading..."}
              </p>
            </div>
            <Badge variant="secondary" className="text-sm">
              {currentPlan.label} — {currentPlan.price}
            </Badge>
          </div>

          {/* Upgrade */}
          <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-2">
            <p className="text-sm font-medium text-foreground">Upgrade your plan</p>
            <p className="text-xs text-muted-foreground">
              Need more credits? Contact us to upgrade:
            </p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" asChild>
                <a href={CONTACT_LINKS.facebook} target="_blank" rel="noopener noreferrer">
                  <MessageCircle className="mr-1.5 h-3.5 w-3.5" />
                  Facebook
                  <ExternalLink className="ml-1 h-3 w-3" />
                </a>
              </Button>
              <Button variant="outline" size="sm" asChild>
                <a href={CONTACT_LINKS.instagram} target="_blank" rel="noopener noreferrer">
                  <MessageCircle className="mr-1.5 h-3.5 w-3.5" />
                  Instagram
                  <ExternalLink className="ml-1 h-3 w-3" />
                </a>
              </Button>
            </div>
          </div>

          {/* Account Info */}
          <div className="border-t border-border pt-3 space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Name</span>
              <span className="text-foreground">{userName}</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Email</span>
              <span className="text-foreground">{userEmail}</span>
            </div>
            {credits && (
              <>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Total credits used</span>
                  <span className="text-foreground">{credits.total_used}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Total purchased</span>
                  <span className="text-foreground">{credits.total_purchased}</span>
                </div>
              </>
            )}
          </div>

          {/* Danger Zone */}
          <div className="border-t border-border pt-3">
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive hover:bg-destructive/10"
              onClick={() => setShowDeleteConfirm(true)}
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />
              Delete my account data
            </Button>
          </div>
        </CardContent>
      </Card>

      <AlertDialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete your account data?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove all your emails, profile data, and credits from EmailBridge. You will be signed out. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteAccount}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? "Deleting..." : "Delete everything"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default AccountSection;
