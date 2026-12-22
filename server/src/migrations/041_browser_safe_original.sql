ALTER TABLE media_encoding_variants
DROP CONSTRAINT media_encoding_variants_quality_check;

ALTER TABLE media_encoding_variants
ADD CONSTRAINT media_encoding_variants_quality_check
CHECK (quality IN ('low', 'med', 'high', 'ori'));
