import Link from "next/link";
import { PUBLIC_REPOSITORY_URL } from "@/lib/marketing/public-repository";

// EBATT-586 (programme eboss-site-2026-10, item P07): the marketing routes, in the order and
// with the labels approved for this column. Short-form copy: do not lengthen a label.
// EBATT-933 (programme features-page-2026-12, item F03): the seventh entry, /features, first.
const PROJECT_LINKS = [
  { href: "/features", label: "Features" },
  { href: "/open-source", label: "Open source" },
  { href: "/commercial-licence", label: "Commercial licence" },
  { href: "/pricing", label: "Pricing" },
  { href: "/trust", label: "Trust the numbers" },
  { href: "/methodology/adr", label: "Adjudication records" },
  { href: "/about", label: "About" },
] as const;

export default function Footer() {
  const currentYear = new Date().getFullYear();

  return (
    <footer className="bg-slate-900 border-t border-slate-700 mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
          {/* Brand Section */}
          <div className="space-y-4">
            <div className="flex items-center space-x-2">
              <div className="w-6 h-6 bg-gradient-to-r from-blue-400 to-blue-600 rounded flex items-center justify-center">
                <span className="text-white font-bold text-sm">e</span>
              </div>
              <span className="text-lg font-bold text-gradient">eBatt.ai</span>
            </div>
            <p className="text-slate-400 text-sm max-w-md">
              Professional battery sizing and hydrogen venting calculations for
              industrial applications. Powered by advanced algorithms and
              industry standards.
            </p>
          </div>

          {/* Quick Links */}
          <div className="space-y-4">
            <h3 className="text-slate-200 font-semibold">Quick Links</h3>
            <nav className="flex flex-col space-y-2">
              <Link
                href="/"
                className="text-slate-400 hover:text-blue-400 text-sm transition-colors duration-200"
              >
                Home
              </Link>
              <Link
                href="/tools/ieee-485-battery-sizing"
                className="text-slate-400 hover:text-blue-400 text-sm transition-colors duration-200"
              >
                IEEE 485 Battery Sizing
              </Link>
              <Link
                href="/tools/hydrogen-venting-calculator"
                className="text-slate-400 hover:text-blue-400 text-sm transition-colors duration-200"
              >
                Hydrogen Venting
              </Link>
              <Link
                href="/tools/dc-system-configurator"
                className="text-slate-400 hover:text-blue-400 text-sm transition-colors duration-200"
              >
                DC System Configurator
              </Link>
              <Link
                href="/methodology"
                className="text-slate-400 hover:text-blue-400 text-sm transition-colors duration-200"
              >
                Methodology
              </Link>
              <Link
                href="/acknowledgments"
                className="text-slate-400 hover:text-blue-400 text-sm transition-colors duration-200"
              >
                Acknowledgments
              </Link>
            </nav>
          </div>

          {/* Contact Info */}
          <div className="space-y-4">
            <h3 className="text-slate-200 font-semibold">Contact</h3>
            <div className="space-y-2 text-sm">
              <p className="text-slate-400">
                <span className="text-slate-300">Email:</span>{" "}
                <a
                  href="mailto:info@ebatt.ai"
                  className="text-blue-400 hover:text-blue-300 transition-colors duration-200"
                >
                  info@ebatt.ai
                </a>
              </p>
              <p className="text-slate-400">
                <span className="text-slate-300">Support:</span>{" "}
                <a
                  href="mailto:support@ebatt.ai"
                  className="text-blue-400 hover:text-blue-300 transition-colors duration-200"
                >
                  support@ebatt.ai
                </a>
              </p>
            </div>
          </div>

          {/* The project (EBATT-586) */}
          <div className="space-y-4">
            <h3 id="footer-the-project" className="text-slate-200 font-semibold">
              The project
            </h3>
            <nav aria-labelledby="footer-the-project" className="flex flex-col space-y-2">
              {PROJECT_LINKS.map(({ href, label }) => (
                <Link
                  key={href}
                  href={href}
                  className="text-slate-400 hover:text-blue-400 text-sm transition-colors duration-200"
                >
                  {label}
                </Link>
              ))}
            </nav>
          </div>
        </div>

        {/* Bottom Section */}
        <div className="mt-8 pt-8 border-t border-slate-700 flex flex-col md:flex-row justify-between items-center space-y-4 md:space-y-0">
          <div className="text-slate-400 text-sm">
            © {currentYear} eBatt Limited. The engineering core is{" "}
            <a href={PUBLIC_REPOSITORY_URL} className="underline hover:text-blue-400">open source</a> under the AGPL.
          </div>
          <div className="flex space-x-6 text-sm">
            <Link
              href="/privacy"
              className="text-slate-400 hover:text-blue-400 transition-colors duration-200"
            >
              Privacy Policy
            </Link>
            <Link
              href="/terms"
              className="text-slate-400 hover:text-blue-400 transition-colors duration-200"
            >
              Terms of Service
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
