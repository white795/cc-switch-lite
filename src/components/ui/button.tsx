import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-control text-sm font-medium transition-all duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        // Primary action bound to global single accent
        default:
          "bg-primary text-primary-foreground shadow-sm hover:bg-primary/90",
        // Destructive action
        destructive:
          "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90",
        // Hairline bordered secondary surface
        outline:
          "border border-border bg-card/70 text-foreground surface-specular hover:bg-elevated/80 hover:border-foreground/15",
        // Quiet elevated surface
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-elevated hover:text-foreground",
        // Transparent ghost control
        ghost: "text-muted-foreground hover:bg-muted/80 hover:text-foreground",
        // MCP semantic action (kept for backward compatibility)
        mcp: "bg-primary text-primary-foreground shadow-sm hover:bg-primary/90",
        // Text link
        link: "text-primary underline-offset-4 hover:underline active:scale-100",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 rounded-control px-3 text-xs",
        lg: "h-10 rounded-control px-6",
        icon: "h-8 w-8 p-1.5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
