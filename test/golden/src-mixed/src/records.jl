@enum Quality GOOD BAD

struct Sample
    time::Float64
    value::Float64
    quality::Quality
end
