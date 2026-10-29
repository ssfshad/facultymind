import { motion } from "framer-motion";
import { ArrowRight, Mail, Brain, Send } from "lucide-react";

const PitchSection = () => (
  <section className="border-t border-border bg-card/50 px-4 py-20">
    <div className="mx-auto max-w-3xl text-center">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.6 }}
      >
        <h2 className="mb-6 text-3xl font-bold text-foreground">
          The pitch is simple
        </h2>
        <p className="mb-10 text-lg leading-relaxed text-muted-foreground">
          You're drowning in email. You don't have time to read 47 newsletters, 12 cold pitches, 
          and 3 actually important client messages. <strong className="text-foreground">EmailBridge reads them for you</strong>, 
          tells you what matters on Telegram, and lets you fire off a polished reply 
          without ever opening Gmail.
        </p>

        <div className="flex flex-col items-center gap-4 sm:flex-row sm:justify-center">
          <div className="flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-accent-foreground">
            <Mail className="h-4 w-4" />
            Email arrives
          </div>
          <ArrowRight className="hidden h-4 w-4 text-muted-foreground sm:block" />
          <div className="flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-accent-foreground">
            <Brain className="h-4 w-4" />
            AI reads & categorizes
          </div>
          <ArrowRight className="hidden h-4 w-4 text-muted-foreground sm:block" />
          <div className="flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground">
            <Send className="h-4 w-4" />
            You get a Telegram ping
          </div>
        </div>

        <p className="mt-10 text-sm text-muted-foreground">
          Built for freelancers, founders, and anyone who treats their inbox like a to-do list.
        </p>
      </motion.div>
    </div>
  </section>
);

export default PitchSection;
