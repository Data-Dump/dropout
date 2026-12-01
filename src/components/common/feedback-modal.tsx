"use client";

import React, { useState, useEffect, useMemo } from "react";
import { useParams, usePathname } from "next/navigation";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useRestaurant } from "@/lib/store/restaurant-store";
import { normalizeTableNumber } from "@/lib/utils";
import { DietBadge } from "@/components/ui/diet-badge";
import {
  Star,
  ShieldCheck,
  MapPin,
  Search,
  UtensilsCrossed,
  Send,
  CheckCircle2,
  X,
} from "lucide-react";
import { toast } from "sonner";

interface FeedbackModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const RATING_LABELS: Record<number, string> = {
  1: "Needs Improvement",
  2: "Below Average",
  3: "Good",
  4: "Very Good",
  5: "Loved It!",
};

const QUICK_TAGS = [
  "Tasty & Fresh",
  "Fast Service",
  "Great Ambience",
  "Value for Money",
  "Serve Hotter",
  "Needs More Spice",
  "Good Packaging",
];

export function FeedbackModal({ open, onOpenChange }: FeedbackModalProps) {
  const params = useParams();
  const pathname = usePathname();
  const { tables, selectedTable, menuItems } = useRestaurant();

  // Resolve table directly from /table/[tableId] URL if present
  const urlDetectedTable = useMemo(() => {
    const rawParam = typeof params?.tableId === "string" ? params.tableId : "";
    const pathMatch = pathname?.match(/^\/table\/([^/]+)/i);
    const rawId = decodeURIComponent(rawParam || (pathMatch ? pathMatch[1] : "")).trim();
    if (!rawId) return null;

    const normalized = normalizeTableNumber(rawId);
    const rawSlug = rawId.toLowerCase().replace(/^table[-_\s]*/i, "");

    const matched = tables.find((t) => {
      if (normalized && t.tableNumber.toLowerCase() === normalized.toLowerCase()) {
        return true;
      }
      const tSlug = t.tableNumber.toLowerCase().replace(/\s+/g, "-").replace(/^table-/, "");
      return tSlug === rawSlug || t.tableNumber.toLowerCase() === rawId.toLowerCase();
    });

    return matched ? matched.tableNumber : normalized;
  }, [params, pathname, tables]);

  const [tableNumber, setTableNumber] = useState<string>("");
  const [dishSearch, setDishSearch] = useState("");
  const [selectedDishName, setSelectedDishName] = useState<string>("Overall Experience");
  const [selectedMenuItemId, setSelectedMenuItemId] = useState<string>("");
  const [showDishDropdown, setShowDishDropdown] = useState(false);
  const [rating, setRating] = useState<number>(5);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  // Auto-select table number from URL (or context) whenever modal opens
  useEffect(() => {
    if (open) {
      const autoTable = urlDetectedTable || selectedTable || tables[0]?.tableNumber || "General";
      setTableNumber(autoTable);
      setSubmitted(false);
    }
  }, [open, urlDetectedTable, selectedTable, tables]);

  const filteredDishes = useMemo(() => {
    const q = dishSearch.trim().toLowerCase();
    const list = menuItems.filter((item) =>
      q ? item.name.toLowerCase().includes(q) || item.categoryName?.toLowerCase().includes(q) : true
    );
    return list.slice(0, 25);
  }, [menuItems, dishSearch]);

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : prev.length < 5 ? [...prev, tag] : prev
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!comment.trim() || comment.trim().length < 2) {
      toast.error("Please write a short feedback note before submitting.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tableNumber: tableNumber || "General",
          dishName: selectedDishName.trim() || "Overall Experience",
          menuItemId: selectedMenuItemId || undefined,
          rating,
          tags: selectedTags,
          comment: comment.trim(),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || "Could not send feedback. Please try again.");
        return;
      }

      setSubmitted(true);
      toast.success("Thank you! Your anonymous feedback was sent.");
      setTimeout(() => {
        setComment("");
        setSelectedTags([]);
        setRating(5);
        setSelectedDishName("Overall Experience");
        setSelectedMenuItemId("");
        setDishSearch("");
        onOpenChange(false);
      }, 1500);
    } catch {
      toast.error("Network error while sending feedback.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto p-5 sm:p-6">
        <DialogHeader>
          <div className="inline-flex items-center gap-1.5 self-start px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 text-[10px] font-extrabold uppercase tracking-wider mb-1">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>100% Anonymous Feedback</span>
          </div>
          <DialogTitle className="text-xl font-black tracking-tight text-foreground">
            Share Your Table Feedback
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            No name or phone required. Helps us make your next bite even better.
          </DialogDescription>
        </DialogHeader>

        {submitted ? (
          <div className="py-10 text-center space-y-3">
            <div className="mx-auto h-14 w-14 rounded-full bg-emerald-500/15 text-emerald-600 flex items-center justify-center">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <h3 className="text-lg font-black text-foreground">Feedback Received!</h3>
            <p className="text-xs text-muted-foreground max-w-xs mx-auto">
              Thank you for sharing your honest review for <strong>{tableNumber}</strong>.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 pt-1">
            {/* Table Number (Auto-selected from URL when on /table/[tableId]) */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-foreground uppercase tracking-wider flex items-center justify-between">
                <span>Dining Table</span>
                {urlDetectedTable && (
                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    Auto-selected from QR
                  </span>
                )}
              </label>

              {urlDetectedTable ? (
                <div className="flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2.5 text-xs font-black text-primary">
                  <MapPin className="h-4 w-4 shrink-0" />
                  <span>{urlDetectedTable}</span>
                </div>
              ) : (
                <select
                  value={tableNumber}
                  onChange={(e) => setTableNumber(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  {tables.map((t) => (
                    <option key={t.tableNumber} value={t.tableNumber}>
                      {t.tableNumber}
                    </option>
                  ))}
                  <option value="General">General / Takeaway</option>
                </select>
              )}
            </div>

            {/* Dish Selector */}
            <div className="space-y-1.5 relative">
              <label className="text-xs font-bold text-foreground uppercase tracking-wider block">
                Which Dish?
              </label>

              <div className="flex items-center justify-between gap-2 rounded-xl border border-input bg-background px-3 py-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <UtensilsCrossed className="h-3.5 w-3.5 text-primary shrink-0" />
                  <span className="text-xs font-bold text-foreground truncate">
                    {selectedDishName}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDishDropdown((v) => !v)}
                  className="text-[11px] font-bold text-primary hover:underline shrink-0"
                >
                  {showDishDropdown ? "Close" : "Change Dish"}
                </button>
              </div>

              {showDishDropdown && (
                <div className="rounded-2xl border border-border bg-card shadow-lg p-2.5 space-y-2">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <input
                      type="text"
                      placeholder="Search dish name..."
                      value={dishSearch}
                      onChange={(e) => setDishSearch(e.target.value)}
                      className="w-full rounded-lg border border-input bg-background pl-8 pr-7 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                      autoFocus
                    />
                    {dishSearch && (
                      <button
                        type="button"
                        onClick={() => setDishSearch("")}
                        className="absolute right-2 top-2 text-muted-foreground hover:text-foreground"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="max-h-44 overflow-y-auto space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDishName("Overall Experience");
                        setSelectedMenuItemId("");
                        setShowDishDropdown(false);
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-bold transition-colors ${
                        selectedDishName === "Overall Experience"
                          ? "bg-primary/10 text-primary"
                          : "hover:bg-muted text-foreground"
                      }`}
                    >
                      Overall Experience (Cafe &amp; Service)
                    </button>

                    {filteredDishes.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setSelectedDishName(item.name);
                          setSelectedMenuItemId(item.id);
                          setShowDishDropdown(false);
                        }}
                        className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
                          selectedDishName === item.name
                            ? "bg-primary/10 text-primary font-bold"
                            : "hover:bg-muted text-foreground"
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <DietBadge type={item.dietType} size="sm" />
                          <span className="truncate">{item.name}</span>
                        </span>
                        <span className="text-[10px] text-muted-foreground shrink-0">
                          {item.categoryName}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Star Rating */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-foreground uppercase tracking-wider">
                  Your Rating
                </label>
                <span className="text-xs font-black text-amber-600">
                  {RATING_LABELS[rating]}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating(star)}
                    className={`flex-1 h-11 rounded-xl border flex items-center justify-center transition-all active:scale-95 ${
                      star <= rating
                        ? "border-amber-400 bg-amber-50 text-amber-500 shadow-2xs"
                        : "border-border bg-background text-stone-300 hover:text-stone-400"
                    }`}
                    aria-label={`Rate ${star} star${star > 1 ? "s" : ""}`}
                  >
                    <Star
                      className={`h-5 w-5 ${star <= rating ? "fill-amber-400 text-amber-500" : ""}`}
                    />
                  </button>
                ))}
              </div>
            </div>

            {/* Quick Tags */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-foreground uppercase tracking-wider block">
                Quick Highlights (Optional)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_TAGS.map((tag) => {
                  const active = selectedTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleTag(tag)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all ${
                        active
                          ? "bg-[#211D1A] text-[#FAF8F5] border-[#211D1A]"
                          : "bg-secondary/60 text-muted-foreground border-border hover:text-foreground"
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Feedback Text */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-foreground uppercase tracking-wider">
                  Your Feedback
                </label>
                <span className="text-[10px] text-muted-foreground">{comment.length}/500</span>
              </div>
              <textarea
                rows={3}
                maxLength={500}
                required
                placeholder="Share your honest thoughts on taste, portion, or service..."
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                className="w-full rounded-xl border border-input bg-background p-3 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary resize-none"
              />
            </div>

            <Button
              type="submit"
              disabled={isSubmitting}
              className="w-full h-11 rounded-xl text-xs font-black gap-2 shadow-sm"
            >
              {isSubmitting ? (
                <span>Submitting Anonymously...</span>
              ) : (
                <>
                  <Send className="h-4 w-4" />
                  <span>Send Anonymous Feedback</span>
                </>
              )}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
