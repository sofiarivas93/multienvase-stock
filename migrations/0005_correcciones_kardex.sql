-- Migration number: 0005
-- Correcciones pedidas al cruzar el kardex "Vaso, Pajita y Pote" con el catálogo de Startsoft.
-- Ojo: una importación posterior de productos pisa nombre y unidad con lo que traiga Startsoft.
UPDATE productos SET nombre = 'PAJITA SORBITO 1X200' WHERE codigo = '55749';
UPDATE productos SET unidad = 'paquete' WHERE codigo = '58947';
