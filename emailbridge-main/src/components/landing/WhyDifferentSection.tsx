import { motion } from "framer-motion";
import { Shield, Zap, Heart, Clock, Bot, CreditCard } from "lucide-react";

const points = [
  {
    icon: Bot,
    title: "AI that actually understands urgency",
    desc: "Not just keyword matching. Our AI reads context, tone, and deadlines to categorize what truly matters.",
  },
  {
    icon: Clock,
    title: "Telegram, not another app",
    desc: "No new app to download. Get alerts where you already are — Telegram. Reply in seconds.",
  },
  {
    icon: CreditCard,
    title: "Pay per email, not per month",
    desc: "No subscriptions. Buy credits when you need them. 50 free emails to start, no strings attached.",
  },
  {
    icon: Heart,
    title: "Gift unlimited promo codes",
    desc: "Love EmailBridge? Create one-time promo codes for friends, reviewers, or anyone you care about.",
  },
  {
    icon: Shield,
    title: "Your data stays yours",
    desc: "OAuth tokens are never exposed to the frontend. Enterprise-grade security from day one.",
  },
  {
    icon: Zap,
    title: "Real-time, not batch",
    desc: "Emails are processed the instant they hit your inbox via Google Pub/Sub. No polling, no delays.",
  },
];

const WhyDifferentSection = () => (
  <section className="border-t border-border px-4 py-20">
    <div className="mx-auto max-w-5xl">
      <motion.h2
        initial={{ opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        className="mb-12 text-center text-3xl font-bold text-foreground"
      >
        Why EmailBridge is different
      </motion.h2>
      <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
        {points.map((p, i) => (
          <motion.div
            key={p.title}
            initial={{ opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ delay: i * 0.08, duration: 0.5 }}
            className="flex gap-4"
          >
            <div className="shrink-0 rounded-xl bg-accent p-2.5">
              <p.icon className="h-5 w-5 text-accent-foreground" />
            </div>
            <div>
              <h3 className="mb-1 font-semibold text-foreground">{p.title}</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">{p.desc}</p>
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  </section>
);

export default WhyDifferentSection;
