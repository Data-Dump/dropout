"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import { FeedbackEntry } from "@/app/api/feedback/route";
import { useRestaurant } from "@/lib/store/restaurant-store";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Star,
  MessageSquareHeart,
  MapPin,
  UtensilsCrossed,
  Search,
  RefreshCw,
  CheckCircle2,
  Trash2,
  Clock,
  AlertTriangle,
  Sparkles,
  CheckCheck,
} from "lucide-react";
import { toast } from "sonner";

export function FeedbackView() {
  const { tables } = useRestaurant();
  const [feedbackList, setFeedbackList] = useState<FeedbackEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [needsMigration, setNeedsMigration] = useState(false);

  const [tableFilter, setTableFilter] = useState<string>("all");
  const [ratingFilter, setRatingFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "unread" | "reviewed">("all");
  const [searchQuery, setSearchQuery] = useState("");

  const fetchFeedback = useCallback(async (isManual = false) => {
    try {
      if (isManual) setRefreshing(true);
      const res = await fetch("/api/feedback", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setFeedbackList(Array.isArray(data?.feedback) ? data.feedback : []);
        setNeedsMigration(Boolean(data?.needsMigration));
      } else {
        const err = await res.json().catch(() => null);
        toast.error(err?.error || "Failed to load feedback");
      }
    } catch {
      toast.error("Network error while loading feedback");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchFeedback();
    const timer = setInterval(() => fetchFeedback(), 15000);
    return () => clearInterval(timer);
  }, [fetchFeedback]);

  const tableOptions = useMemo(() => {
    const set = new Set<string>(tables.map((t) => t.tableNumber));
    feedbackList.forEach((f) => set.add(f.tableNumber));
    return Array.from(set).sort((a, b) => {
      const numA = parseInt(a.replace(/\D/g, "") || "0", 10);
      const numB = parseInt(b.replace(/\D/g, "") || "0", 10);
      if (numA && numB && numA !== numB) return numA - numB;
      return a.localeCompare(b);
    });
  }, [tables, feedbackList]);

  const metrics = useMemo(() => {
    const total = feedbackList.length;
    const avgRating =
      total > 0
        ? (feedbackList.reduce((acc, f) => acc + f.rating, 0) / total).toFixed(1)
        : "0.0";
    const positiveCount = feedbackList.filter((f) => f.rating >= 4).length;
    const lowCount = feedbackList.filter((f) => f.rating <= 3).length;
    const unreadCount = feedbackList.filter((f) => !f.isResolved).length;

    return { total, avgRating, positiveCount, lowCount, unreadCount };
  }, [feedbackList]);

  const filteredFeedback = useMemo(() => {
    return feedbackList.filter((f) => {
      if (tableFilter !== "all" && f.tableNumber !== tableFilter) return false;
      if (ratingFilter === "5" && f.rating !== 5) return false;
      if (ratingFilter === "4" && f.rating !== 4) return false;
      if (ratingFilter === "low" && f.rating > 3) return false;
      if (statusFilter === "unread" && f.isResolved) return false;
      if (statusFilter === "reviewed" && !f.isResolved) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchTable = f.tableNumber.toLowerCase().includes(q);
        const matchDish = f.dishName.toLowerCase().includes(q);
        const matchComment = f.comment.toLowerCase().includes(q);
        const matchTags = f.tags.some((t) => t.toLowerCase().includes(q));
        return matchTable || matchDish || matchComment || matchTags;
      }
      return true;
    });
  }, [feedbackList, tableFilter, ratingFilter, statusFilter, searchQuery]);

  const handleToggleResolved = async (item: FeedbackEntry) => {
    const nextVal = !item.isResolved;
    setFeedbackList((prev) =>
      prev.map((f) => (f.id === item.id ? { ...f, isResolved: nextVal } : f))
    );

    try {
      const res = await fetch("/api/feedback", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, isResolved: nextVal }),
      });
      if (!res.ok) throw new Error();
      toast.success(nextVal ? "Marked as reviewed" : "Moved back to unread");
    } catch {
      setFeedbackList((prev) =>
        prev.map((f) => (f.id === item.id ? { ...f, isResolved: item.isResolved } : f))
      );
      toast.error("Failed to update feedback status");
    }
  };

  const handleMarkAllReviewed = async () => {
    if (metrics.unreadCount === 0) return;
    setFeedbackList((prev) => prev.map((f) => ({ ...f, isResolved: true })));
    try {
      const res = await fetch("/api/feedback", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markAllResolved: true }),
      });
      if (!res.ok) throw new Error();
      toast.success("All feedback marked as reviewed");
    } catch {
      fetchFeedback();
      toast.error("Could not update all items");
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this feedback entry permanently?")) return;
    const prevList = feedbackList;
    setFeedbackList((prev) => prev.filter((f) => f.id !== id));
    try {
      const res = await fetch(`/api/feedback?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error();
      toast.success("Feedback deleted");
    } catch {
      setFeedbackList(prevList);
      toast.error("Failed to delete feedback");
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-black text-foreground tracking-tight flex items-center gap-2">
            <span>Anonymous Table Feedback</span>
            {metrics.unreadCount > 0 && (
              <Badge className="bg-amber-500 text-stone-950 font-black text-[10px]">
                {metrics.unreadCount} New
              </Badge>
            )}
          </h3>
          <p className="text-xs text-muted-foreground">
            Honest anonymous guest reviews showing table number, dish, rating &amp; comments.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {metrics.unreadCount > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleMarkAllReviewed}
              className="h-9 rounded-xl text-xs font-bold gap-1.5"
            >
              <CheckCheck className="h-4 w-4 text-emerald-600" />
              <span>Mark All Reviewed</span>
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchFeedback(true)}
            className="h-9 rounded-xl text-xs font-bold gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-primary" : ""}`} />
            <span>Refresh</span>
          </Button>
        </div>
      </div>

      {needsMigration && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-1.5">
          <div className="flex items-center gap-2 font-black">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <span>Supabase Table Setup Needed (`public.table_feedback`)</span>
          </div>
          <p>
            Run the migration SQL in Supabase Dashboard → SQL Editor to start storing anonymous table feedback in your database.
          </p>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-border/80 bg-card p-4 shadow-xs space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Total Reviews
            </span>
            <div className="h-7 w-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
              <MessageSquareHeart className="h-4 w-4" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-foreground">{metrics.total}</div>
          <span className="text-[11px] text-muted-foreground">100% anonymous entries</span>
        </div>

        <div className="rounded-2xl border border-border/80 bg-card p-4 shadow-xs space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Avg Rating
            </span>
            <div className="h-7 w-7 rounded-lg bg-amber-500/15 text-amber-600 flex items-center justify-center">
              <Star className="h-4 w-4 fill-amber-500" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-foreground">
            {metrics.avgRating} <span className="text-sm font-bold text-muted-foreground">/ 5</span>
          </div>
          <span className="text-[11px] text-muted-foreground">Overall guest satisfaction</span>
        </div>

        <div className="rounded-2xl border border-border/80 bg-card p-4 shadow-xs space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              4–5 Star Praise
            </span>
            <div className="h-7 w-7 rounded-lg bg-emerald-500/10 text-emerald-700 flex items-center justify-center">
              <Sparkles className="h-4 w-4" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-emerald-700">
            {metrics.positiveCount}
          </div>
          <span className="text-[11px] text-muted-foreground">Happy dining moments</span>
        </div>

        <div className="rounded-2xl border border-border/80 bg-card p-4 shadow-xs space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Needs Attention
            </span>
            <div className="h-7 w-7 rounded-lg bg-rose-500/10 text-rose-600 flex items-center justify-center">
              <AlertTriangle className="h-4 w-4" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-rose-600">
            {metrics.lowCount}
          </div>
          <span className="text-[11px] text-muted-foreground">1–3 star reviews to inspect</span>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl border border-border bg-secondary/50 p-0.5 text-xs font-bold">
            {(["all", "unread", "reviewed"] as const).map((st) => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-lg capitalize transition-all ${
                  statusFilter === st ? "bg-card text-foreground shadow-xs" : "text-muted-foreground"
                }`}
              >
                {st === "unread" ? `New (${metrics.unreadCount})` : st}
              </button>
            ))}
          </div>

          <select
            value={tableFilter}
            onChange={(e) => setTableFilter(e.target.value)}
            className="rounded-xl border border-input bg-card px-3 py-1.5 text-xs font-bold cursor-pointer"
          >
            <option value="all">All Tables</option>
            {tableOptions.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={ratingFilter}
            onChange={(e) => setRatingFilter(e.target.value)}
            className="rounded-xl border border-input bg-card px-3 py-1.5 text-xs font-bold cursor-pointer"
          >
            <option value="all">All Ratings</option>
            <option value="5">5 Stars Only</option>
            <option value="4">4 Stars Only</option>
            <option value="low">1–3 Stars (Low)</option>
          </select>
        </div>

        <div className="relative min-w-[240px]">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="text"
            placeholder="Search dish, table, or feedback..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full rounded-xl border border-input bg-card pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>
      </div>

      {/* Feedback List */}
      {loading ? (
        <div className="rounded-2xl border border-border/80 bg-card p-12 text-center text-xs text-muted-foreground">
          Loading guest feedback...
        </div>
      ) : filteredFeedback.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/80 bg-card/60 p-12 text-center space-y-2">
          <MessageSquareHeart className="h-9 w-9 mx-auto text-muted-foreground/50" />
          <p className="font-bold text-sm text-foreground">No feedback found</p>
          <p className="text-xs text-muted-foreground max-w-sm mx-auto">
            When guests tap &quot;Feedback&quot; on any table menu and submit their thoughts, it will appear here with table number and dish details.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredFeedback.map((item) => {
            const isLow = item.rating <= 3;

            return (
              <div
                key={item.id}
                className={`rounded-2xl border p-4 sm:p-5 bg-card shadow-xs flex flex-col justify-between gap-3 transition-all ${
                  !item.isResolved
                    ? isLow
                      ? "border-rose-300 ring-1 ring-rose-200 bg-rose-50/20"
                      : "border-amber-300 ring-1 ring-amber-200/70"
                    : "border-border/80 opacity-85"
                }`}
              >
                <div className="space-y-3">
                  {/* Top Row: Table Number + Dish + Rating */}
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#211D1A] text-[#FAF8F5] text-xs font-black">
                        <MapPin className="h-3 w-3 text-primary" />
                        <span>{item.tableNumber}</span>
                      </span>

                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-secondary border border-border/60 text-foreground text-xs font-bold">
                        <UtensilsCrossed className="h-3 w-3 text-primary" />
                        <span>{item.dishName}</span>
                      </span>
                    </div>

                    <div className="flex items-center gap-0.5 bg-amber-50 border border-amber-200 px-2 py-1 rounded-lg">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <Star
                          key={s}
                          className={`h-3.5 w-3.5 ${
                            s <= item.rating ? "fill-amber-400 text-amber-500" : "text-stone-300"
                          }`}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Tags */}
                  {item.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {item.tags.map((tag, idx) => (
                        <span
                          key={idx}
                          className="px-2 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-bold border border-primary/20"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Feedback Comment */}
                  <p className="text-sm text-foreground font-medium leading-relaxed bg-secondary/40 rounded-xl p-3 border border-border/50">
                    &ldquo;{item.comment}&rdquo;
                  </p>
                </div>

                {/* Footer: Timestamp & Actions */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/50 text-xs">
                  <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Clock className="h-3 w-3" />
                    <span>
                      {new Date(item.createdAt).toLocaleString("en-IN", {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleToggleResolved(item)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                        item.isResolved
                          ? "bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100"
                          : "bg-card border-border text-foreground hover:bg-muted"
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{item.isResolved ? "Reviewed" : "Mark Reviewed"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDelete(item.id)}
                      className="p-1.5 rounded-lg border border-border text-muted-foreground hover:text-rose-600 hover:border-rose-300 transition-colors"
                      title="Delete feedback"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
