CREATE OR REPLACE FUNCTION public.protect_profile_approval()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Allow changes from service/admin contexts (no JWT claims, e.g. direct SQL or service role)
  IF NEW.approval_status IS DISTINCT FROM OLD.approval_status
     AND auth.uid() IS NOT NULL
     AND NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only admins can change approval_status';
  END IF;
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;