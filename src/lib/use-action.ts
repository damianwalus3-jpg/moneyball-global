import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

/** Shared mutation feedback and query invalidation for D1-first pages. */
export function useAction<TArgs, TResult = unknown>(
  fn: (args: TArgs) => Promise<TResult>,
  opts: { success?: string | ((result: TResult) => string); onDone?: (result: TResult) => void } = {},
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (result) => {
      await Promise.all([
        // D1-first application views.
        queryClient.invalidateQueries({ queryKey: ["d1-bankroll"] }),
        queryClient.invalidateQueries({ queryKey: ["d1-coupon-page-data"] }),
        queryClient.invalidateQueries({ queryKey: ["d1-latest-scan-run"] }),
        queryClient.invalidateQueries({ queryKey: ["d1-dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["d1-dashboard-coupons"] }),
        queryClient.invalidateQueries({ queryKey: ["live-d1-match-page"] }),
        queryClient.invalidateQueries({ queryKey: ["live-d1-statistics"] }),
        queryClient.resetQueries({ queryKey: ["results-pages"] }),
        queryClient.resetQueries({ queryKey: ["prediction-pages"] }),
        queryClient.invalidateQueries({ queryKey: ["prediction-coupon-legs"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard-summary"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard-selected-picks"] }),
        queryClient.invalidateQueries({ queryKey: ["coupon-finance-summary"] }),
        queryClient.invalidateQueries({ queryKey: ["jackpot-entries"] }),
        queryClient.invalidateQueries({ queryKey: ["tracker-categories"] }),
        queryClient.invalidateQueries({ queryKey: ["tracker-category-summary"] }),
        queryClient.invalidateQueries({ queryKey: ["tracker-unclassified"] }),
        queryClient.invalidateQueries({ queryKey: ["tracker-source-audit"] }),
        queryClient.invalidateQueries({ queryKey: ["d1-coupons"] }),
        // Legacy keys remain invalidated for the dormant compatibility components.
        queryClient.invalidateQueries({ queryKey: ["table"] }),
        queryClient.invalidateQueries({ queryKey: ["coupon-page-data"] }),
        queryClient.invalidateQueries({ queryKey: ["match-page-data"] }),
        queryClient.resetQueries({ queryKey: ["history-pages"] }),
        queryClient.invalidateQueries({ queryKey: ["statistics-page-data"] }),
        queryClient.invalidateQueries({ queryKey: ["match-predictions"] }),
        queryClient.invalidateQueries({ queryKey: ["match-settlement-context"] }),
      ]);
      const message = typeof opts.success === "function" ? opts.success(result) : opts.success;
      if (message) toast.success(message);
      opts.onDone?.(result);
    },
    onError: async (error: Error) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["d1-bankroll"] }),
        queryClient.invalidateQueries({ queryKey: ["d1-coupon-page-data"] }),
        queryClient.invalidateQueries({ queryKey: ["d1-dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["d1-dashboard-coupons"] }),
        queryClient.invalidateQueries({ queryKey: ["live-d1-match-page"] }),
        queryClient.invalidateQueries({ queryKey: ["live-d1-statistics"] }),
        queryClient.resetQueries({ queryKey: ["results-pages"] }),
        queryClient.resetQueries({ queryKey: ["prediction-pages"] }),
        queryClient.invalidateQueries({ queryKey: ["table"] }),
        queryClient.invalidateQueries({ queryKey: ["coupon-page-data"] }),
        queryClient.invalidateQueries({ queryKey: ["match-page-data"] }),
        queryClient.resetQueries({ queryKey: ["history-pages"] }),
      ]);
      toast.error(error.message);
    },
  });
}
