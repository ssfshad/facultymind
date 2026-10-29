const Footer = () => (
  <footer className="border-t border-border px-4 py-8">
    <div className="mx-auto max-w-5xl text-center text-sm text-muted-foreground">
      © {new Date().getFullYear()} EmailBridge. Built for those who hate inbox zero.
    </div>
  </footer>
);

export default Footer;
