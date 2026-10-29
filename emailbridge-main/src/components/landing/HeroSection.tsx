import { motion } from "framer-motion";
import { Mail, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { ThemeToggle } from "@/components/ThemeToggle";

const HeroSection = () => {
  const { signInWithGoogle } = useAuth();

  return (
    <section className="relative overflow-hidden px-4 pb-20 pt-32">
      <div className="absolute right-4 top-4 z-10">
        <ThemeToggle />
      </div>
      <div className="absolute inset-0 -z-10">
        <div className="absolute left-1/2 top-0 -translate-x-1/2 h-[600px] w-[800px] rounded-full bg-primary/8 blur-3xl" />
      </div>

      <div className="mx-auto max-w-3xl text-center">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6 }}
        >
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-border bg-card px-4 py-1.5 text-sm text-muted-foreground">
            <Mail className="h-4 w-4 text-primary" />
            <span>Gmail → Telegram, automated</span>
            <Send className="h-4 w-4 text-primary" />
          </div>

          <h1 className="mb-6 text-5xl font-extrabold tracking-tight text-foreground sm:text-6xl">
            Manage your Gmail
            <br />
            <span className="text-primary">from Telegram</span>
          </h1>

          <p className="mx-auto mb-10 max-w-xl text-lg text-muted-foreground">
            EmailBridge sends you AI-powered summaries of urgent emails on Telegram
            and lets you reply with a quick note — turned into a professional response automatically.
          </p>

          <Button
            size="lg"
            onClick={signInWithGoogle}
            className="h-14 rounded-2xl px-8 text-base font-semibold shadow-lg shadow-primary/25 transition-shadow hover:shadow-xl hover:shadow-primary/30"
          >
            <Mail className="mr-2 h-5 w-5" />
            Connect Gmail
          </Button>

          <p className="mt-4 text-sm text-muted-foreground">
            50 free email credits · No credit card required
          </p>
        </motion.div>
      </div>
    </section>
  );
};

export default HeroSection;
