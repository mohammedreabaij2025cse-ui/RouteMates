ALTER TABLE public.rides
  ADD COLUMN pickup_latitude double precision,
  ADD COLUMN pickup_longitude double precision,
  ADD CONSTRAINT rides_pickup_coordinates_valid CHECK (
    (pickup_latitude IS NULL AND pickup_longitude IS NULL)
    OR (
      pickup_latitude IS NOT NULL
      AND pickup_longitude IS NOT NULL
      AND pickup_latitude BETWEEN -90 AND 90
      AND pickup_longitude BETWEEN -180 AND 180
    )
  );
